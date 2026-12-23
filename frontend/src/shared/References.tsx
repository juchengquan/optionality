import { useState } from "react";

import { SOURCES, type Source } from "backend/schemas/sources";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

import type { Reference } from "./api";
import { ConfirmDelete } from "./ConfirmDelete";
import { RawDetails } from "./ErrorWords";
import { rawReason } from "./errors";
import { InfoLabel } from "./InfoLabel";
import { referenceTitle } from "./readings";

/** Which Securities are kept on the page, and the door for adding one (ADR 0018, 0019).
 *
 *  In the Service panel rather than on the page, for the same reason the column pickers are not:
 *  this is set once and read never. The STRIP is what gets read, and it carries a figure and a
 *  dash and nothing else — so the reason a Reference has no figure lives here, in full, where
 *  somebody has come to do something about it.
 */
export function References({
  references, onAdd, onRemove, pending = false,
}: {
  references: Reference[];
  /** answers whether it landed, so the boxes are cleared only on a Reference that now exists */
  onAdd: (body: { code: string; label?: string; source: Source }) =>
    Promise<boolean>;
  onRemove: (id: string) => void;
  /** a keep or drop the service has taken and the list does not show yet: said, and every write
   *  held until it does, because a second press while the References are slow makes the same
   *  change twice (#335) */
  pending?: boolean;
}) {
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [source, setSource] = useState<Source>(SOURCES[0]);

  return (
    <section data-testid="references">
      <h3 className="text-sm font-semibold mb-1">References</h3>
      {pending ? <p className="meta" role="status">refreshing references…</p> : null}
      {references.length === 0 ? (
        <p className="meta">none yet: the ones you add show at the top of the page</p>
      ) : (
        <ul className="meta">
          {references.map((r) => (
            <li key={r.id}>
              {referenceTitle(r)}
              {/* the whole sentence, where the pill shows a dash: a class refusal reads
                  "US stock indices are not supported", which is the one thing that explains why
                  an index cannot be kept directly (ADR 0018) */}
              {r.error ? <>{` — ${r.error}`}<RawDetails plain={r.error} raw={rawReason(r, "error")} /></> : ""}
              {/* its own wording: the default reassures about a threshold and about muting, and a
                  Reference has neither — what it actually costs is nothing, which is worth saying
                  rather than leaving the monitor's sentence to imply otherwise */}
              <ConfirmDelete
                name={referenceTitle(r)} what="reference" onConfirm={() => onRemove(r.id)}
                disabled={pending}
                description={
                  "This takes it off the page. Nothing is watching it and nothing is derived from"
                  + " it, so there is nothing else to lose — keeping it again is one line in this"
                  + " box."
                }
              >
                remove
              </ConfirmDelete>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void onAdd({
            code,
            ...(label ? { label } : {}),
            source,
          }).then((landed) => {
            if (!landed) return;
            setCode("");
            setLabel("");
            // the source is NOT cleared: adding two References from one vendor is the common
            // case, and resetting it would make the second one a mistake waiting to happen
          });
        }}
      >
        <Field>
          <InfoLabel htmlFor="r-code" label="code">
            The code as the source writes it, such as US.SPY. It's checked with that source before it's
            added.
          </InfoLabel>
          <Input id="r-code" aria-label="code" value={code} placeholder="US.SPY" required
                 onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="r-label">name (optional)</FieldLabel>
          <Input id="r-label" aria-label="name (optional)" value={label} placeholder="SPX"
                 onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field>
          <InfoLabel htmlFor="r-source" label="source">
            Who supplies the figure. ibkr and yahoo say when it's delayed. moomoo doesn't, so no mark
            there doesn't mean it's live.
          </InfoLabel>
          <NativeSelect
            id="r-source"
            aria-label="source"
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            {/* the schema's own list, so a vendor added beside its client reaches this box with
                nobody editing this file — these were three hand-written tags, and the union they
                spelled was written out in four more places */}
            {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </NativeSelect>
        </Field>
        {/* "add", as what it does (part H); named in full, since the header's add is beside it */}
        <Button type="submit" size="sm" variant="secondary" disabled={pending} aria-label="add reference">add</Button>
      </form>
    </section>
  );
}
