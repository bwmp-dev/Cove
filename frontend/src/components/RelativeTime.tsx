import { formatAbsolute, formatRelative } from "../lib/format";
import { useNow } from "../lib/hooks";
import { useDisplayTimeZone } from "../lib/timezone";

export function RelativeTime({ value, className = "" }: { value: string; className?: string }) {
  const now = useNow(15_000);
  const timeZone = useDisplayTimeZone();
  return (
    <time dateTime={value} title={formatAbsolute(value, timeZone)} className={`whitespace-nowrap ${className}`}>
      {formatRelative(value, now)}
    </time>
  );
}

// Plain text for a timestamp shown in full. Option labels and other strings need formatAbsolute with useDisplayTimeZone instead.
export function AbsoluteTime({ value }: { value: string }) {
  const timeZone = useDisplayTimeZone();
  return <>{formatAbsolute(value, timeZone)}</>;
}

// Reads "Setup command expires in 5 minutes" or "... expired 5 minutes ago" so past deadlines are not phrased as future ones.
export function ExpiryTime({ value, subject }: { value: string; subject?: string }) {
  const now = useNow(15_000);
  const timeZone = useDisplayTimeZone();
  const verb = Date.parse(value) <= now ? "expired" : "expires";
  return (
    <span>
      {subject ? `${subject} ${verb}` : verb.charAt(0).toUpperCase() + verb.slice(1)}{" "}
      <time dateTime={value} title={formatAbsolute(value, timeZone)} className="whitespace-nowrap">
        {formatRelative(value, now)}
      </time>
    </span>
  );
}
