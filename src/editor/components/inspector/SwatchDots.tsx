import { useId } from "react";

/** A row of colours to pick one from, named as it's picked; picking the one that's on goes back to the usual. */
export function SwatchDots<T extends string>({ label, value, usual, options, testId, onChange }: { label: string; value: T | null; usual: string; options: ReadonlyArray<{ value: T; label: string; shade: string }>; testId: string; onChange: (value: T | null) => void }) {
  const id = useId();
  return (
    <div className="field">
      <span className="field-label" id={id}>
        {label} <span className="swatch-value">{options.find((o) => o.value === value)?.label ?? usual}</span>
      </span>
      <div className="swatch-dots" role="group" aria-labelledby={id} data-testid={testId}>
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} aria-label={o.label} title={o.label} className={value === o.value ? "is-active" : undefined} style={{ background: o.shade }} onClick={() => onChange(value === o.value ? null : o.value)} data-testid={`${testId}-${o.value}`} />
        ))}
      </div>
    </div>
  );
}
