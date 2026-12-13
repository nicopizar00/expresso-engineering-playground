"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";
import type { LucideIcon } from "lucide-react";
import type { ProductCategory } from "@/lib/api/expresso-api";
import {
  EMBED_PING_INTERVAL_MS,
  EMBED_READY_TIMEOUT_MS,
  PING_MESSAGE,
  isReadyMessage,
} from "@/lib/visualizer/bridge";
import { productCupSrc } from "@/lib/visualizer/product-cup";

interface ProductCupVisualProps {
  category: ProductCategory;
  icon: LucideIcon;
  color: string;
  iconClassName: string;
}

export function ProductCupVisual({
  category,
  icon: Icon,
  color,
  iconClassName,
}: ProductCupVisualProps) {
  const fallback = (
    <Icon
      className={iconClassName}
      style={{ color }}
      data-testid="product-visual-icon"
      aria-hidden="true"
    />
  );
  const src = productCupSrc(category);
  return src ? <DrinkCupVisual src={src} fallback={fallback} /> : fallback;
}

function DrinkCupVisual({
  src,
  fallback,
}: {
  src: string;
  fallback: ReactElement;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );

  useEffect(() => {
    if (status !== "loading") return;

    const origin = window.location.origin;
    function handleReady(event: MessageEvent) {
      if (isReadyMessage(event, iframeRef.current?.contentWindow, origin)) {
        setStatus((current) => (current === "loading" ? "ready" : current));
      }
    }
    function ping() {
      iframeRef.current?.contentWindow?.postMessage(
        { type: PING_MESSAGE },
        origin,
      );
    }

    window.addEventListener("message", handleReady);
    ping();
    const interval = window.setInterval(ping, EMBED_PING_INTERVAL_MS);
    const timeout = window.setTimeout(() => {
      setStatus((current) => (current === "loading" ? "failed" : current));
    }, EMBED_READY_TIMEOUT_MS);

    return () => {
      window.removeEventListener("message", handleReady);
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [status]);

  return (
    <>
      {status !== "ready" && fallback}
      {status !== "failed" && (
        <iframe
          ref={iframeRef}
          src={src}
          data-testid="product-cup-iframe"
          title="3D cup"
          aria-hidden="true"
          tabIndex={-1}
          sandbox="allow-scripts allow-same-origin"
          className="absolute inset-0 h-full w-full border-0"
          style={{
            pointerEvents: "none",
            visibility: status === "ready" ? "visible" : "hidden",
          }}
        />
      )}
    </>
  );
}
