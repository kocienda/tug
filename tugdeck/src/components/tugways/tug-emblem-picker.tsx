/**
 * TugEmblemPicker — choose an emblem and its tint.
 *
 * A row of tints, the ink first and then the eight series hues, over the
 * hundred emblems ten across, two families of five to a row ([B05]). The
 * emblem and the tint worn now are pressed. A press applies at once: a tint
 * re-tints the emblem worn now, and an emblem is taken in the tint shown.
 *
 * The picker disables nothing ([B10]): two owners may share an emblem by
 * choice. It marks what is worth knowing before choosing. An emblem the
 * rotation has used this round carries a dot under it, and one an open owner
 * wears now is drawn quieter and names its wearer in its tooltip.
 *
 * The component is the face alone: what is worn, what was used and what a
 * pick does are its host's, passed in.
 *
 * **Laws:** [L06] the marks and the tint are `data-*` attributes CSS reads;
 * [L19] component authoring guide; [L20] reads only its own tokens.
 *
 * @module components/tugways/tug-emblem-picker
 */

import "./tug-emblem-picker.css";

import React from "react";

import { EMBLEM_FAMILIES, EMBLEMS, EMBLEM_TINTS, emblemById, emblemTint } from "@/lib/emblems";
import { cn } from "@/lib/utils";
import { TugPressable } from "./tug-pressable";

export interface TugEmblemPickerProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "title"> {
  /** What the picker changes, as its heading says it: "Sheet split's emblem". */
  title: string;
  /** The emblem worn now; null when none has been given. */
  emblem: string | null;
  /** The tint worn now, a series hue 1 to 8; null for the ink. */
  tint: number | null;
  /** The emblems the rotation has used this round. */
  used: ReadonlySet<string>;
  /** Each emblem another open owner wears now, and who. */
  worn: ReadonlyMap<string, string>;
  /** Take a look. */
  onPick: (emblem: string, tint: number | null) => void;
}

const HUES: readonly number[] = Array.from({ length: EMBLEM_TINTS }, (_, i) => i + 1);

/** An emblem's tooltip: its name, then what the picker knows of it. */
export function emblemPickerTip(
  emblem: { readonly name: string },
  family: string,
  wornBy: string | undefined,
  used: boolean,
): string {
  if (wornBy !== undefined) return `${emblem.name} · worn by ${wornBy}`;
  if (used) return `${emblem.name} · used this round`;
  return `${emblem.name} · ${family}`;
}

export const TugEmblemPicker = React.forwardRef<HTMLDivElement, TugEmblemPickerProps>(function TugEmblemPicker(
  { title, emblem, tint, used, worn, onPick, className, ...rest },
  ref,
) {
  const current = emblemById(emblem);
  const hue = emblemTint(tint);
  // A tint is a tint of an emblem: with none worn yet it tints the first.
  const tinted = current?.id ?? EMBLEMS[0].id;
  return (
    <div
      ref={ref}
      data-slot="tug-emblem-picker"
      {...rest}
      className={cn("tug-emblem-picker", className)}
      role="dialog"
      aria-label={title}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="tug-emblem-picker-head">
        <span className="tug-emblem-picker-title">{title}</span>
        <span className="tug-emblem-picker-current" data-slot="tug-emblem-picker-current">
          {current?.name ?? "none"}
        </span>
      </div>
      <div className="tug-emblem-picker-tints" role="group" aria-label="Tint">
        <TugPressable
          type="button"
          className="tug-emblem-picker-tint"
          data-ink=""
          aria-pressed={hue === null}
          aria-label="Ink"
          title="Ink"
          onClick={() => onPick(tinted, null)}
        />
        {HUES.map((n) => (
          <TugPressable
            key={n}
            type="button"
            className="tug-emblem-picker-tint"
            data-hue={n}
            aria-pressed={hue === n}
            aria-label={`Tint ${n}`}
            title={`Tint ${n}`}
            onClick={() => onPick(tinted, n)}
          />
        ))}
      </div>
      <div className="tug-emblem-picker-grid" role="group" aria-label="Emblem" data-tint={hue ?? undefined}>
        {EMBLEM_FAMILIES.map((family) =>
          family.emblems.map((e) => {
            const wornBy = worn.get(e.id);
            const isUsed = used.has(e.id);
            const Icon = e.icon;
            return (
              <TugPressable
                key={e.id}
                type="button"
                className="tug-emblem-picker-emblem"
                data-emblem={e.id}
                data-used={isUsed || undefined}
                data-worn={wornBy !== undefined || undefined}
                aria-pressed={e.id === current?.id}
                aria-label={e.name}
                title={emblemPickerTip(e, family.name, wornBy, isUsed)}
                onClick={() => onPick(e.id, hue)}
              >
                <Icon size={16} strokeWidth={2} aria-hidden="true" />
              </TugPressable>
            );
          }),
        )}
      </div>
    </div>
  );
});
