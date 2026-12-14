/** The document formats people recognise by their icon. */
export type FileType = "pdf" | "docx";

// Each format's color is the one people know it by, so it stays the same in both themes.
const FILE_TYPE_DISPLAY = {
  pdf: { label: "PDF", color: "#d93025" },
  docx: { label: "DOCX", color: "#2b579a" },
} satisfies Record<FileType, { label: string; color: string }>;

/**
 * A document's icon: a page with a folded corner and its format on a colored band across it. The
 * page is white in both themes, like the file icons people see on their desktop.
 */
export function FileTypeIcon({ type, className }: { type: FileType; className: string }) {
  const display = FILE_TYPE_DISPLAY[type];
  return (
    <svg viewBox="0 0 32 40" className={className} role="img" aria-label={`${display.label} file`}>
      <path
        d="M5 1.5h15.5l8 8V37a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 37V3A1.5 1.5 0 0 1 5 1.5z"
        fill="#ffffff"
        stroke="#c4cad4"
      />
      <path d="M20.5 1.5V8a1.5 1.5 0 0 0 1.5 1.5h6.5" fill="#eef1f5" stroke="#c4cad4" />
      <path d="M8 12h10M8 15.5h14" stroke="#d6dbe3" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="0.5" y="19" width="27" height="14" rx="2" fill={display.color} />
      <text
        x="14"
        y="29.5"
        textAnchor="middle"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        fontSize={display.label.length > 3 ? 8 : 9.5}
        fontWeight="700"
        letterSpacing="0"
        fill="#ffffff"
      >
        {display.label}
      </text>
    </svg>
  );
}
