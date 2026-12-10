import { useEffect, useRef } from "react";

export function MessageList({ messages, isLoading }) {
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  if (messages.length === 0 && !isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <div className="max-w-md space-y-2">
          <h2 className="text-base font-medium text-slate-800">
            Ask a question
          </h2>
          <p className="text-sm text-slate-500">
            Enter your question below to query the RAG knowledge base.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex ${
              msg.role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <div
              className={`max-w-[85%] rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                msg.role === "user"
                  ? "bg-slate-900 text-white"
                  : msg.isError
                  ? "border border-red-200 bg-red-50 text-red-800"
                  : "border border-slate-200 bg-white text-slate-800 shadow-xs"
              }`}
            >
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wider opacity-60">
                {msg.role === "user" ? "You" : msg.isError ? "Error" : "Assistant"}
              </div>
              <div>{msg.content}</div>
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex justify-start">
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 shadow-xs">
              Thinking...
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
