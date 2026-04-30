"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * File picker for a profile photo. Renders a circular preview that also
 * acts as the click target. The file is sent up via the parent form's
 * FormData (name="avatar"), so this is a leaf component.
 */
export function AvatarPicker({
  initialUrl,
  initialInitials,
  size = 80,
}: {
  initialUrl?: string | null;
  initialInitials?: string;
  size?: number;
}) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialUrl ?? null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
      }
    };
  }, []);

  function pick() {
    inputRef.current?.click();
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
    const url = URL.createObjectURL(file);
    previewObjectUrlRef.current = url;
    setPreviewUrl(url);
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={pick}
        className="group relative overflow-hidden rounded-full border border-border bg-muted shadow-sm transition hover:border-brand-gold-500/60"
        style={{ width: size, height: size }}
        aria-label="Upload profile photo"
      >
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt="" className="h-full w-full object-cover" />
        ) : initialInitials ? (
          <span className="flex h-full w-full items-center justify-center font-serif text-lg text-[hsl(var(--brand-gold-600))]">
            {initialInitials}
          </span>
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground">
            <Camera className="h-5 w-5" />
          </span>
        )}
        <span className="absolute inset-x-0 bottom-0 bg-black/40 py-1 text-center text-[10px] font-medium uppercase tracking-wider text-white opacity-0 transition group-hover:opacity-100">
          Upload
        </span>
      </button>
      <input
        ref={inputRef}
        name="avatar"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={onFile}
        className="hidden"
      />
      <span className="text-[10px] text-muted-foreground">JPEG / PNG / WebP · ≤ 5 MB</span>
    </div>
  );
}
