import { useCallback, useEffect, useState } from "react";
import toast, { Toaster } from "react-hot-toast";
import { askQuestion, checkHealth } from "../../../api/ragApi";
import { ChatInput } from "../../../components/ChatInput";
import { Header } from "../../../components/Header";
import { LogsDrawer } from "../../../components/LogsDrawer";
import { MessageList } from "../../../components/MessageList";
import { clearLogs, logger, subscribeLogs } from "../../../utils/logger";

export function RagChatPage() {
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [healthStatus, setHealthStatus] = useState("checking");
  const [logs, setLogs] = useState([]);
  const [showLogs, setShowLogs] = useState(false);

  useEffect(() => subscribeLogs(setLogs), []);

  const verifyHealth = useCallback(async (showToastOnError = false) => {
    try {
      await checkHealth();
      setHealthStatus("online");
    } catch (error) {
      setHealthStatus("offline");
      if (showToastOnError) toast.error(error.message || "Backend is unreachable");
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    checkHealth()
      .then(() => {
        if (isMounted) setHealthStatus("online");
      })
      .catch(() => {
        if (isMounted) setHealthStatus("offline");
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleSend = async (questionText) => {
    const trimmed = questionText.trim();
    if (!trimmed) {
      toast.error("Please enter a question.");
      return;
    }

    setMessages((previous) => [...previous, {
      id: `user-${Date.now()}`,
      role: "user",
      content: trimmed,
    }]);
    setIsLoading(true);

    try {
      const data = await askQuestion(trimmed);
      setHealthStatus("online");
      setMessages((previous) => [...previous, {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: data.answer || "No answer returned.",
      }]);
    } catch (error) {
      const statusPrefix = error.status ? `[${error.status}] ` : "";
      const errorMessage = `${statusPrefix}${error.message || "Failed to get an answer."}`;
      toast.error(errorMessage);
      if (error.status === 0 || error.status === 503) setHealthStatus("offline");
      setMessages((previous) => [...previous, {
        id: `error-${Date.now()}`,
        role: "assistant",
        isError: true,
        content: errorMessage,
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClearChat = () => {
    setMessages([]);
    logger.info("UI", "Chat history cleared");
    toast.success("Chat cleared");
  };

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-slate-900">
      <Toaster position="top-right" toastOptions={{ duration: 4000, style: { fontSize: "13px" } }} />
      <Header
        healthStatus={healthStatus}
        onRefreshHealth={() => {
          setHealthStatus("checking");
          verifyHealth(true);
        }}
        onClearChat={handleClearChat}
        hasMessages={messages.length > 0}
        logCount={logs.length}
        showLogs={showLogs}
        onToggleLogs={() => setShowLogs((previous) => !previous)}
      />
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <MessageList messages={messages} isLoading={isLoading} />
          <ChatInput onSend={handleSend} isLoading={isLoading} />
        </main>
        {showLogs && (
          <LogsDrawer
            logs={logs}
            onClear={() => {
              clearLogs();
              toast.success("Logs cleared");
            }}
            onClose={() => setShowLogs(false)}
          />
        )}
      </div>
    </div>
  );
}
