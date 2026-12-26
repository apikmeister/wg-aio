"use client";

import { useId, useState } from "react";
import type { ChangeEvent } from "react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { ProblemAlert } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";
import { PHOTO_TYPES, takePicked, uploadPhoto } from "@/lib/uploads";
import type { UploadPurpose } from "@/lib/uploads";

type Texts = {
  add: string;
  uploading: (progress: { done: number; total: number }) => string;
  wrongType: string;
  failed: string;
};

// picks photos for a Job or a Listing, sends each straight to the bucket, then lets the screen reload what the server kept
export function PhotoUpload({
  ownerId,
  purpose,
  texts,
  onSettled,
  quiet = false,
}: {
  ownerId: string;
  purpose: UploadPurpose;
  texts: Texts;
  onSettled: () => Promise<unknown>;
  quiet?: boolean;
}) {
  const inputId = useId();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [wrongType, setWrongType] = useState(false);

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      setProgress({ done: 0, total: files.length });
      for (const [i, file] of files.entries()) {
        await uploadPhoto(ownerId, file, purpose);
        setProgress({ done: i + 1, total: files.length });
      }
    },
    onSettled: async () => {
      await onSettled();
      setProgress(null);
    },
  });

  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const { files, allPhotos } = takePicked(e);
    if (files.length === 0) return;
    setWrongType(!allPhotos);
    if (allPhotos) upload.mutate(files);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={inputId}
          className={`${buttonVariants(quiet ? { variant: "ghost", size: "sm" } : { variant: "secondary" })} cursor-pointer`}
        >
          {quiet && (
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
            >
              <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.3l1.4-2h7.6l1.4 2h2.3A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
          )}
          {texts.add}
        </label>
        <input
          id={inputId}
          type="file"
          accept={PHOTO_TYPES.join(",")}
          multiple
          className="sr-only"
          disabled={upload.isPending}
          onChange={picked}
        />
        {progress && (
          <span role="status" className="text-sm text-muted">
            {texts.uploading(progress)}
          </span>
        )}
      </div>
      {wrongType && <ProblemAlert problem={{ slug: "upload-rejected" }} text={texts.wrongType} />}
      {upload.isError && (
        <ProblemAlert problem={problemInfo(upload.error)} text={texts.failed} onRetry={() => upload.reset()} />
      )}
    </>
  );
}
