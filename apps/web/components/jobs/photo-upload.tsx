"use client";

import { useId, useState } from "react";
import type { ChangeEvent } from "react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { ProblemAlert } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";
import { isPhotoType, PHOTO_TYPES, uploadJobPhoto } from "@/lib/uploads";
import type { JobPhotoPurpose } from "@/lib/uploads";

type Texts = {
  add: string;
  uploading: (progress: { done: number; total: number }) => string;
  wrongType: string;
  failed: string;
};

// picks photos, sends each straight to the bucket, then lets the screen reload what the server kept
export function PhotoUpload({
  jobId,
  purpose,
  texts,
  onSettled,
}: {
  jobId: string;
  purpose: JobPhotoPurpose;
  texts: Texts;
  onSettled: () => Promise<unknown>;
}) {
  const inputId = useId();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [wrongType, setWrongType] = useState(false);

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      setProgress({ done: 0, total: files.length });
      for (const [i, file] of files.entries()) {
        await uploadJobPhoto(jobId, file, purpose);
        setProgress({ done: i + 1, total: files.length });
      }
    },
    onSettled: async () => {
      await onSettled();
      setProgress(null);
    },
  });

  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    const ok = files.every((f) => isPhotoType(f.type));
    setWrongType(!ok);
    if (ok) upload.mutate(files);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className={`${buttonVariants({ variant: "secondary" })} cursor-pointer`}>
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
