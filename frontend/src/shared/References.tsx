import { useState } from "react";

import { SOURCES, type Source } from "backend/schemas/sources";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

import type { Reference } from "./api";
import { ConfirmDelete } from "./ConfirmDelete";
import { RawDetails } from "./ErrorWords";
import { rawReason } from "./errors";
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
      <h3 className="text-sm font-semibold mb-1">On the page</h3>
      {pending ? <p className="meta" role="status">refreshing references…</p> : null}
      {references.length === 0 ? (
        <p className="meta">nothing kept — the pills at the top of the page stay away until there are</p>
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
          <FieldLabel htmlFor="r-code">code</FieldLabel>
          <Input id="r-code" aria-label="code" value={code} placeholder="US.SPY" required
                 onChange={(e) => setCode(e.target.value)} />
          <FieldDescription>
            A raw code, not an expiry and a strike: a Reference is any Security the Provider can
            quote. The service probes it live before it agrees to remember it, so a code nothing
            can price is refused here rather than becoming a permanent dash.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="r-label">call it</FieldLabel>
          <Input id="r-label" aria-label="call it" value={label} placeholder="SPX"
                 onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="r-source">from</FieldLabel>
          <NativeSelect
            id="r-source"
            aria-label="from"
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            {/* the schema's own list, so a vendor added beside its client reaches this box with
                nobody editing this file — these were three hand-written tags, and the union they
                spelled was written out in four more places */}
            {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </NativeSelect>
          <FieldDescription>
            Which vendor answers for this code. Named outright and not "the Provider", so the page
            can say where the figure came from — the only reason a Reference is allowed a source
            the rest of the service does not use. A vendor this build cannot reach is refused here
            too, with that reason.
          </FieldDescription>
          <FieldDescription>
            Only some vendors say how fresh a figure is. <strong>ibkr</strong> reports which data
            tier served it, and <strong>yahoo</strong> reports how many minutes late it is — so
            the page can say those. Where an <strong>ibkr</strong> index sends only its last
            close, as it does overnight, the service shows that close and marks it last known
            itself. <strong>moomoo</strong> reports nothing of the kind, so a
            moomoo figure carries no freshness mark, and the absence of one there means "it never
            said" rather than "it is live".
          </FieldDescription>
        </Field>
        {/* "add", as what it does (part H); named in full, since the header's add is beside it */}
        <Button type="submit" size="sm" variant="secondary" disabled={pending} aria-label="add reference">add</Button>
      </form>
    </section>
  );
}
