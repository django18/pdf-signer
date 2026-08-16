import { useCallback, useRef, useState } from 'react';

interface DropzoneProps {
  readonly onFile: (file: File) => void;
  readonly error: string | null;
  readonly busy: boolean;
}

export function Dropzone({ onFile, error, busy }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files[0];
      if (file) onFile(file);
    },
    [onFile],
  );

  return (
    <div className="dropzone-wrap">
      <div
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click();
        }}
      >
        <div className="dropzone__icon" aria-hidden="true">
          ⬆
        </div>
        <h2>{busy ? 'Opening…' : 'Drop a PDF here'}</h2>
        <p className="muted">or click to choose a file — nothing is uploaded, it all stays in this tab</p>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = '';
          }}
        />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
