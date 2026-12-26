import { useEffect, useState } from "react";

/** The address of a picture that is in memory, for an `<img>`. It is given back with the picture. */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<{ of: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const made = URL.createObjectURL(blob);
    setUrl({ of: blob, url: made });
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url && url.of === blob ? url.url : null;
}
