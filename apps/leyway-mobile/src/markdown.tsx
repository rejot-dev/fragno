import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Alert, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Markdown, {
  type ASTNode,
  MarkdownIt,
  type RenderRules,
} from "react-native-markdown-display";

import { colors, fonts, space } from "./theme";

// Addresses written out bare, as the assistant mostly writes them, become links too; the parser
// only links the bracketed kind unless asked.
const parser = MarkdownIt({ typographer: true, linkify: true });

// The narrowest a column of long cells gets, which is about three words. A phone fits three such
// columns; a table that needs more scrolls sideways rather than squeezing them.
const TABLE_COLUMN_MIN_WIDTH = 96;
// About what a character of a cell takes, with the cell's padding, to size a column by its words.
const TABLE_CHARACTER_WIDTH = 8;
// A column counts for at least a few characters and at most a short sentence, so neither an empty
// column vanishes nor one long cell takes the table.
const TABLE_COLUMN_CHARACTERS = { least: 4, most: 32 };

/** A cell's words. Only its leaves count: the nodes above them repeat what they hold. */
function plainText(node: ASTNode): string {
  return node.children.length === 0 ? node.content : node.children.map(plainText).join("");
}

/**
 * How a table's columns share its width. The renderer's own cells are all equally wide, so a
 * column of times stands in white space while one of subjects wraps into tall rows. Here a column
 * weighs what its longest cell holds, and is never narrower than its words need, up to the least
 * width of a long column.
 */
type TableColumn = { weight: number; minWidth: number };

const columnsByTable = new WeakMap<ASTNode, TableColumn[]>();

function tableColumns(table: ASTNode): TableColumn[] {
  let columns = columnsByTable.get(table);
  if (columns === undefined) {
    const longest: number[] = [];
    for (const row of table.children.flatMap((section) => section.children)) {
      for (const [column, cell] of row.children.entries()) {
        longest[column] = Math.max(longest[column] ?? 0, plainText(cell).trim().length);
      }
    }
    columns = longest.map((characters) => {
      const weight = Math.min(
        Math.max(characters, TABLE_COLUMN_CHARACTERS.least),
        TABLE_COLUMN_CHARACTERS.most,
      );
      return {
        weight,
        minWidth: Math.min(weight * TABLE_CHARACTER_WIDTH + 2 * space.s100, TABLE_COLUMN_MIN_WIDTH),
      };
    });
    columnsByTable.set(table, columns);
  }
  return columns;
}

/** A table's cell, as wide as its column's share of the table. */
function tableCell(node: ASTNode, children: ReactNode, ancestors: ASTNode[]) {
  const table = ancestors.find((ancestor) => ancestor.type === "table");
  const column = table === undefined ? undefined : tableColumns(table)[node.index];
  return (
    <View
      key={node.key}
      style={[styles.cell, { flexGrow: column?.weight ?? 1, minWidth: column?.minWidth ?? 0 }]}
    >
      {children}
    </View>
  );
}

const rules: RenderRules = {
  image: (node) => (
    <Picture
      key={node.key}
      source={String(node.attributes.src ?? "")}
      alt={String(node.attributes.alt ?? "")}
    />
  ),
  paragraph: (node, children, parent, inherited) => (
    <View
      key={node.key}
      style={[
        (inherited as { _VIEW_SAFE_paragraph: ViewStyle })._VIEW_SAFE_paragraph,
        parent.some((ancestor) => ancestor.type === "list_item") && styles.paragraphInItem,
      ]}
    >
      {children}
    </View>
  ),
  blockquote: (node, children) => (
    <View key={node.key} style={styles.quote}>
      <View style={styles.quoteBody}>{children}</View>
    </View>
  ),
  table: (node, children) => (
    <ScrollingTable
      key={node.key}
      minWidth={tableColumns(node).reduce((total, column) => total + column.minWidth, 0)}
    >
      {children}
    </ScrollingTable>
  ),
  th: tableCell,
  td: tableCell,
  // The design system marks list rows with a small square, where the renderer's own bullet is a
  // faint middle dot; numbers keep one column, so wrapped lines align under the item's text.
  list_item: (node, children, parent) => {
    const list = parent[0];
    const first = Number(list?.attributes.start ?? 1);
    return (
      <View key={node.key} style={styles.listItem}>
        {list?.type === "ordered_list" ? (
          <Text style={styles.listNumber}>{first + node.index}.</Text>
        ) : (
          <View style={styles.listSquare} />
        )}
        <View style={styles.listContent}>{children}</View>
      </View>
    );
  },
};

/**
 * A table in one of two ways, never between them. While its columns fit the reply at their least
 * widths, `minWidth` in all, it is a plain block whose columns share the reply's width, with
 * nothing to drag. Only a table that needs more scrolls sideways, at exactly that width, under a
 * border that stays in place.
 */
function ScrollingTable({ minWidth, children }: { minWidth: number; children: ReactNode }) {
  // Unknown until the table is laid out, which a table that fits never waits for.
  const [available, setAvailable] = useState<number | null>(null);
  const scrolls = available !== null && available < minWidth;
  return (
    <View
      style={styles.table}
      onLayout={(event) => {
        // The rows lie inside the table's border.
        setAvailable(event.nativeEvent.layout.width - 2 * styles.table.borderWidth);
      }}
    >
      {scrolls ? (
        // The rows get their width in points: left to the layout to work out inside a scroll
        // view, their cells collapse and leave a blank box.
        <ScrollView horizontal bounces={false}>
          <View style={{ width: minWidth }}>{children}</View>
        </ScrollView>
      ) : (
        children
      )}
    </View>
  );
}

/**
 * The files of the conversation's scope: where one opens on the web, by its path, such as
 * `/workspace/notes.md`, and an image among them as an image address. Null where no scope is
 * known, which leaves file links as plain text and file images as what they are said to show.
 */
type WorkspaceFiles = {
  url: (path: string) => string;
  readImage: (path: string) => Promise<string>;
};

export const WorkspaceFilesContext = createContext<WorkspaceFiles | null>(null);

const FILE_PATH = new RegExp(`^(?:\\${FILE_ROOTS.workspace}|\\${FILE_ROOTS.static})\\/`, "u");

/**
 * What is known of a picture once it was shown: its bytes' address, for one read from the files,
 * and its shape. A picture drawn again, as when its message scrolls back into view, then shows at
 * once and at its size, instead of as an empty wide box first.
 */
type KnownPicture = { address?: string; shape?: number };

// Per scope's files, so one account's pictures never show for another's paths.
const picturesByFiles = new WeakMap<WorkspaceFiles, Map<string, KnownPicture>>();
const picturesFromWeb = new Map<string, KnownPicture>();

function knownPictures(files: WorkspaceFiles | null): Map<string, KnownPicture> {
  if (files === null) {
    return picturesFromWeb;
  }
  let known = picturesByFiles.get(files);
  if (known === undefined) {
    known = new Map();
    picturesByFiles.set(files, known);
  }
  return known;
}

/**
 * A picture the assistant shows, in a reply or an interface, moving ones included: from the web by
 * its address, or from the scope's files by its path. It takes the reply's width at the picture's own shape, once that is
 * known. One that cannot be read shows as what it is said to show.
 */
export function Picture({ source, alt }: { source: string; alt: string }) {
  const files = useContext(WorkspaceFilesContext);
  const onWeb = /^https?:\/\//iu.test(source);
  const inFiles = FILE_PATH.test(source) && files !== null;
  const known = knownPictures(files);
  const [read, setRead] = useState(() => known.get(source)?.address ?? null);
  const [failed, setFailed] = useState(false);
  // Width over height; a wide guess holds the picture's place until it loads.
  const [shape, setShape] = useState(() => known.get(source)?.shape ?? 16 / 9);

  useEffect(() => {
    if (!inFiles || read !== null) {
      return undefined;
    }
    let current = true;
    files.readImage(source).then(
      (address) => {
        known.set(source, { ...known.get(source), address });
        if (current) {
          setRead(address);
        }
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [inFiles, read, files, known, source]);

  const address = onWeb ? source : read;
  // The same object while the address is the same: a new one each time the chat draws again, as
  // it does on every keystroke, makes the image view load the picture anew, which flickers.
  const imageSource = useMemo(() => (address === null ? null : { uri: address }), [address]);

  if (failed || (!onWeb && !inFiles)) {
    return <Text style={styles.em}>{alt}</Text>;
  }
  return (
    <View style={[styles.picture, { aspectRatio: shape }]}>
      {imageSource === null ? null : (
        <Image
          accessibilityLabel={alt}
          source={imageSource}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          onLoad={(event) => {
            const loaded = event.source.width / event.source.height;
            known.set(source, { ...known.get(source), shape: loaded });
            setShape(loaded);
          }}
          onError={() => {
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}

/**
 * Opens a link in the in-app browser. The assistant links files by their path, which opens in
 * Leyway's files; any other address it wrote opens once the reader agrees.
 */
function openLink(url: string, files: { url: (path: string) => string } | null) {
  if (FILE_PATH.test(url) && files !== null) {
    void WebBrowser.openBrowserAsync(files.url(url));
  } else if (/^https?:\/\//i.test(url)) {
    Alert.alert("Open this link?", url, [
      { text: "Cancel", style: "cancel" },
      { text: "Open", onPress: () => void WebBrowser.openBrowserAsync(url) },
    ]);
  }
  // Handled here, so the renderer does not open it too.
  return false;
}

/**
 * Whether the words take the reply's whole width: anything but one plain paragraph. A reply sized
 * to its words only works for a single run of text. Lists and tables give the layout no width of
 * their own, so a reply holding them shrinks to its widest line of plain text, such as a short
 * heading, and its lists wrap word by word down the screen.
 */
export function fillsColumn(text: string) {
  const words = text.trim();
  // More than one line, a line that opens a block (a heading, list item, quote, table or code),
  // or a picture, which is as wide as the reply.
  return (
    /\n/u.test(words) ||
    /^(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/u.test(words) ||
    /!\[/u.test(words)
  );
}

/**
 * What the assistant wrote, formatted as the web chat formats it (.bo-session-markdown in the
 * design system's theme.css): muted prose under ink headings, with code and tables on the page's
 * second surface.
 */
export function MarkdownText({ text }: { text: string }) {
  const files = useContext(WorkspaceFilesContext);
  // Kept the same between draws: the renderer draws again only when what it is given changes, and
  // each time it does it builds its blocks anew, which empties every picture and table in them.
  const onLinkPress = useCallback((url: string) => openLink(url, files), [files]);
  return (
    // Every block ends with the space to the next one; this takes back the last block's.
    <View style={[styles.blocks, /^\s*#{1,6} /u.test(text) && styles.startsWithHeading]}>
      <Markdown style={styles} rules={rules} markdownit={parser} onLinkPress={onLinkPress}>
        {text}
      </Markdown>
    </View>
  );
}

// Blocks sit a paragraph's space apart, and a heading opens its section with twice that above it,
// so a reply reads as sections rather than one run of lines.
const block = { marginTop: 0, marginBottom: space.s150 };
// The family carries the weight, so the system must not embolden it again.
const strong = { fontFamily: fonts.semibold, fontWeight: "normal", color: colors.fg } as const;
const heading = { ...strong, marginTop: space.s150, marginBottom: space.s100 };
const mono = { fontFamily: fonts.mono, fontSize: 13, color: colors.fg };
const surface = {
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 4,
  backgroundColor: colors.panel,
};
const styles = StyleSheet.create({
  blocks: { marginBottom: -space.s150 },
  // Takes back the space a heading opens its section with, where the reply starts with one.
  startsWithHeading: { marginTop: -space.s150 },
  // A size up from the web's, which is set for a pointer and a desk.
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.muted },
  paragraph: block,
  heading1: { ...heading, fontSize: 20, lineHeight: 26 },
  heading2: { ...heading, fontSize: 17, lineHeight: 24 },
  heading3: { ...heading, fontSize: 15, lineHeight: 22 },
  heading4: { ...heading, fontSize: 15, lineHeight: 22 },
  heading5: { ...heading, fontSize: 15, lineHeight: 22 },
  heading6: { ...heading, fontSize: 15, lineHeight: 22 },
  strong,
  em: { fontStyle: "italic" },
  // Never taller than most of a phone's screen; a tall picture is shown whole within that.
  picture: {
    width: "100%",
    maxHeight: 420,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.stone,
  },
  link: { color: colors.fg, textDecorationLine: "underline" },
  hr: {
    height: 1,
    marginTop: space.s050,
    marginBottom: space.s200,
    backgroundColor: colors.border,
  },
  // Items sit as far apart as paragraphs do: on a phone they wrap to several lines each, and
  // closer together they run into one block.
  bullet_list: { ...block, gap: space.s150 },
  ordered_list: { ...block, gap: space.s150 },
  // The list's gap alone sets its items apart, so the list ends where any other block does.
  listItem: { flexDirection: "row", gap: space.s150 },
  // A paragraph in an item ends where its words do: most items hold bare text and no paragraph,
  // and taking a paragraph's space back from every item pulled the bare ones up over each other
  // and the last one's words into the reply's bottom edge.
  paragraphInItem: { marginBottom: 0 },
  // Centered on the item's first line, which is 24 tall.
  listSquare: {
    width: 5,
    height: 5,
    marginTop: 10,
    marginHorizontal: space.s050,
    backgroundColor: colors.muted2,
  },
  listNumber: {
    minWidth: space.s200,
    fontFamily: fonts.semibold,
    fontSize: 15,
    lineHeight: 24,
    fontVariant: ["tabular-nums"],
    color: colors.muted2,
  },
  // An item written as several paragraphs keeps them apart itself.
  listContent: { flex: 1, gap: space.s100 },
  // Quoted words, such as an email the assistant read out: set in from a rule in the stone of the
  // brand's secondary surfaces.
  quote: {
    ...block,
    borderLeftWidth: 3,
    borderLeftColor: colors.stone,
    paddingLeft: space.s150,
  },
  // Takes back the space the quote's last block ends with, so the rule is as tall as the words.
  quoteBody: { marginBottom: -space.s150 },
  // Text within text takes a background but no border or padding, so inline code is a tint.
  code_inline: { ...mono, backgroundColor: colors.stone, borderWidth: 0 },
  code_block: { ...mono, ...surface, ...block, lineHeight: 20, padding: space.s150 },
  fence: { ...mono, ...surface, ...block, lineHeight: 20, padding: space.s150 },
  table: { ...surface, ...block, overflow: "hidden" },
  thead: { backgroundColor: colors.panel2 },
  tr: { borderBottomWidth: 1, borderColor: colors.border },
  // A cell's words, set tighter than prose: a table is read across, not down. Its box is `cell`.
  th: { ...strong, fontSize: 13, lineHeight: 18 },
  td: { fontSize: 13, lineHeight: 18 },
  // Columns share the row by their weights alone, so a column is the same width in every row.
  cell: { flexShrink: 1, flexBasis: 0, paddingHorizontal: space.s100, paddingVertical: space.s100 },
});
