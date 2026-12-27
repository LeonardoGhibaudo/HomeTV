import React, { useMemo } from "react";
import { generateQrMatrix } from "../lib/qr";

interface QrCodeProps {
  value: string;
  size?: number;
  className?: string;
}

export const QrCode: React.FC<QrCodeProps> = React.memo(
  ({ value, size = 140, className = "" }) => {
    const matrix = useMemo(() => generateQrMatrix(value), [value]);
    const count = matrix.length;
    const quiet = 2;
    const viewSize = count + quiet * 2;

    return (
      <div
        className={`inline-flex items-center justify-center rounded-2xl bg-white p-2 shadow-lg ${className}`}
        style={{ width: size, height: size }}
      >
        <svg
          viewBox={`0 0 ${viewSize} ${viewSize}`}
          width="100%"
          height="100%"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR Code per ${value}`}
        >
          <rect width={viewSize} height={viewSize} fill="#ffffff" />
          {matrix.map((row, r) =>
            row.map((dark, c) =>
              dark ? (
                <rect
                  key={`${r}-${c}`}
                  x={c + quiet}
                  y={r + quiet}
                  width={1}
                  height={1}
                  fill="#0b1020"
                />
              ) : null
            )
          )}
        </svg>
      </div>
    );
  }
);

QrCode.displayName = "QrCode";
