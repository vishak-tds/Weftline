"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUp, Eraser, Sparkles } from "lucide-react";
import { BRAND } from "@/config/brand";
import { STARTERS, ask, type Answer } from "@/assistant";
import { productionAlerts } from "@/domain/daily";
import { useDb, useMe, useNow, useQuery } from "./provider";
import { Round, cx } from "./kit";

interface Turn {
  id: number;
  question: string;
  answer: Answer;
}
interface Chat {
  turns: Turn[];
  send: (text: string) => void;
  clear: () => void;
}
const ChatContext = createContext<Chat | null>(null);

/** Lives in the app layout, so the conversation survives moving between screens. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const db = useDb();
  const { user, today } = useMe();
  const now = useNow();
  const [state, setState] = useState<{ userId: string; turns: Turn[] }>({ userId: user.id, turns: [] });
  const turns = useMemo(() => (state.userId === user.id ? state.turns : []), [state, user.id]);
  const value = useMemo<Chat>(
    () => ({
      turns,
      send: (text) => {
        const q = text.trim();
        if (!q) return;
        setState((s) => {
          const prev = s.userId === user.id ? s.turns : [];
          return { userId: user.id, turns: [...prev, { id: prev.length + 1, question: q, answer: ask(db, user, today, q, now) }] };
        });
      },
      clear: () => setState({ userId: user.id, turns: [] }),
    }),
    [turns, db, user, today, now],
  );
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

function useChat(): Chat {
  const c = useContext(ChatContext);
  if (!c) throw new Error("ChatProvider is missing");
  return c;
}

export function AssistantPanel({ className, bare }: { className?: string; bare?: boolean }) {
  const { turns, send, clear } = useChat();
  const { user, today } = useMe();
  const [text, setText] = useState("");
  const brief = useQuery((r) => {
    const a = productionAlerts(r, today);
    return a[0] ? `${a.length} ${a.length === 1 ? "thing needs" : "things need"} attention, starting with ${a[0].title.charAt(0).toLowerCase()}${a[0].title.slice(1)}.` : "Every department is inside its limits.";
  }, [today]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [turns.length]);
  const last = turns[turns.length - 1];
  const follow = last ? last.answer.follow : STARTERS;

  return (
    <section aria-label="Assistant" className={cx("flex min-h-0 flex-col", !bare && "card overflow-hidden", className)}>
      <div className={cx("flex items-center justify-between gap-3", bare ? "pb-3" : "px-5 pt-5 pb-3")}>
        <div className="flex items-center gap-2.5">
          <span className="icon-tile size-9">
            <Sparkles size={17} aria-hidden />
          </span>
          <div>
            <h2 className="text-[16px] leading-tight font-medium">Ask {BRAND.product}</h2>
            <p className="text-[12.5px] text-muted">Answers from your live data, by fixed rules</p>
          </div>
        </div>
        {turns.length > 0 && (
          <Round label="Clear the conversation" onClick={clear}>
            <Eraser size={15} />
          </Round>
        )}
      </div>

      <div className={cx("min-h-0 flex-1 space-y-4 overflow-y-auto pb-4", !bare && "px-5")} aria-live="polite">
        {turns.length === 0 && <div className="rounded-[18px] rounded-tl-md bg-well px-4 py-3 text-[14px]">Hello {user.name.split(" ")[0]}. {brief}</div>}
        {turns.map((t) => (
          <div key={t.id} className="space-y-2.5">
            <p className="ml-auto w-fit max-w-[88%] rounded-[18px] rounded-tr-md bg-deep px-4 py-2.5 text-[14px] text-white">{t.question}</p>
            <div className="rounded-[18px] rounded-tl-md bg-well px-4 py-3 text-[14px]">
              <p>{t.answer.text}</p>
              {t.answer.rows && t.answer.rows.length > 0 && (
                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    {t.answer.head && (
                      <thead>
                        <tr>
                          {t.answer.head.map((h, i) => (
                            <th key={h} className={cx("pb-1 font-medium text-muted", i ? "pl-3 text-right" : "text-left")}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                    )}
                    <tbody>
                      {t.answer.rows.map((r, n) => (
                        <tr key={n}>
                          {r.map((c, i) => (
                            <td key={i} className={cx("tnum border-t border-line py-1.5 align-top", i ? "pl-3 text-right" : "text-left")}>
                              {c}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {t.answer.href && (
                <Link href={t.answer.href} className="mt-2 inline-block font-medium text-deep underline underline-offset-2">
                  {t.answer.hrefLabel}
                </Link>
              )}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2" ref={end}>
          {follow.map((f) => (
            <button key={f} type="button" onClick={() => send(f)} className="rounded-full border border-line-2 bg-white px-3.5 py-1.5 text-left text-[13px] hover:border-mid hover:bg-well">
              {f}
            </button>
          ))}
        </div>
      </div>

      <form
        className={cx(!bare && "px-4 pb-4")}
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
          setText("");
        }}
      >
        <div className="flex items-center gap-2 rounded-full border border-line-2 bg-white py-1.5 pr-1.5 pl-4 focus-within:border-deep">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask a question" aria-label="Ask a question" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted" />
          <button type="submit" aria-label="Send" disabled={!text.trim()} className="grid size-9 flex-none place-items-center rounded-full bg-[#101b2d] text-white disabled:opacity-40">
            <ArrowUp size={17} aria-hidden />
          </button>
        </div>
      </form>
    </section>
  );
}
