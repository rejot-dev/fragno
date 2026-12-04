import { Link, Outlet, useLoaderData, useOutletContext, useParams } from "react-router";

import type { TelegramChatSummary } from "@fragno-dev/telegram-fragment";

import type { Route } from "./+types/messages";
import { telegramConnection } from "./connection.server";
import { fetchTelegramChats } from "./data";
import type { TelegramLayoutContext } from "./shared";

type TelegramMessagesLoaderData = {
  configError: string | null;
  chatsError: string | null;
  chats: TelegramChatSummary[];
};

export type TelegramMessagesOutletContext = {
  chats: TelegramChatSummary[];
  selectedChatId: string | null;
  basePath: string;
};

export const middleware: Route.MiddlewareFunction[] = [telegramConnection.requireConfigured];

export async function loader({ request, context }: Route.LoaderArgs) {
  const connection = telegramConnection.require({ request, context });
  const { configError } = await connection.configuration();
  if (configError) {
    return {
      configError,
      chatsError: null,
      chats: [],
    } satisfies TelegramMessagesLoaderData;
  }

  const { chats, chatsError } = await fetchTelegramChats(request, context, connection.scope);
  if (chatsError) {
    return {
      configError: null,
      chatsError,
      chats: [],
    } satisfies TelegramMessagesLoaderData;
  }

  return {
    configError: null,
    chatsError: null,
    chats,
  } satisfies TelegramMessagesLoaderData;
}

export default function BackofficeOrganizationTelegramMessagesLayout() {
  const { chats, configError, chatsError } = useLoaderData<typeof loader>();
  const { basePath: integrationBasePath } = useOutletContext<TelegramLayoutContext>();
  const { chatId } = useParams();
  const selectedChatId = chatId ?? null;
  const basePath = `${integrationBasePath}/messages`;
  const isDetailRoute = Boolean(selectedChatId);

  if (configError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {configError}
      </div>
    );
  }

  if (chatsError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {chatsError}
      </div>
    );
  }

  if (!chats.length) {
    return (
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        No chats yet. Once the bot joins a chat, it will appear here.
      </div>
    );
  }

  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";

  return (
    <section className="grid gap-space-150 lg:grid-cols-[1fr_1.5fr]">
      <div
        className={`${listVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Chats
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              Chat overview
            </h2>
          </div>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {chats.length} total
          </span>
        </div>

        <div className="mt-space-150 space-y-space-100">
          {chats.map((chat) => {
            const title = chat.title || chat.username || `Chat ${chat.id}`;
            const isSelected = chat.id === selectedChatId;
            return (
              <Link
                key={chat.id}
                to={`${basePath}/${chat.id}`}
                aria-current={isSelected ? "page" : undefined}
                className={
                  isSelected
                    ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                    : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
                }
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--bo-fg)]">{title}</p>
                    <p className="text-xs text-[var(--bo-muted-2)]">
                      {chat.type} · {chat.id}
                    </p>
                  </div>
                  <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase">
                    {chat.isForum ? "Forum" : chat.type}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      <div
        className={`${detailVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <Outlet
          context={{
            chats,
            selectedChatId,
            basePath,
          }}
        />
      </div>
    </section>
  );
}
