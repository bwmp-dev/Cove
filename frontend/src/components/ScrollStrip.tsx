import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

const fades = {
  start: "mask-l-from-[calc(100%-3.5rem)] mask-l-to-[calc(100%-1.75rem)]",
  end: "mask-r-from-[calc(100%-3.5rem)] mask-r-to-[calc(100%-1.75rem)]",
};

// A row of tabs that scrolls sideways when it does not fit. Each side with more tabs fades out behind an arrow.
// The arrows are pointer shortcuts only: keyboard and screen reader users reach every tab directly.
export function ScrollStrip({ current, children, className = "" }: { current: string; children: ReactNode; className?: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });

  useEffect(() => {
    const element = strip.current;
    if (!element || !content.current) return;
    const measure = () => {
      const start = element.scrollLeft > 1;
      const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setMore((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(content.current);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);

  // Centres the selected tab, clear of the faded edges.
  useEffect(() => {
    const element = strip.current;
    const selected = element?.querySelector("[aria-current=page], [aria-pressed=true]");
    if (!element || !selected) return;
    const bounds = element.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    element.scrollLeft += tab.left - bounds.left - (bounds.width - tab.width) / 2;
  }, [current]);

  const scroll = (direction: 1 | -1) => strip.current?.scrollBy({ left: direction * strip.current.clientWidth * 0.75, behavior: "auto" });
  const arrow = "absolute inset-y-0 flex w-8 cursor-pointer items-center text-fg-muted hover:text-fg";
  return (
    <div className={`relative min-w-0 ${className}`}>
      <div ref={strip} data-strip className={`scroll-px-14 overflow-x-auto [scrollbar-width:none] ${more.start ? fades.start : ""} ${more.end ? fades.end : ""}`}>
        <div ref={content} className="w-max min-w-full">
          {children}
        </div>
      </div>
      {more.start && (
        <button type="button" aria-hidden tabIndex={-1} data-more="start" onClick={() => scroll(-1)} className={`${arrow} left-0 justify-start`}>
          <ChevronLeft className="size-4" />
        </button>
      )}
      {more.end && (
        <button type="button" aria-hidden tabIndex={-1} data-more="end" onClick={() => scroll(1)} className={`${arrow} right-0 justify-end`}>
          <ChevronRight className="size-4" />
        </button>
      )}
    </div>
  );
}
