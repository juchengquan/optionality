"""What a Reference reads. Mirrors typescript/src/domain/reference.ts (ADR 0018, amended by 0019).

A Reference is a Security kept on the page to read the market by: it never alarms, need not be held,
and no rule reads one.

There is no arithmetic left. `scale` was here for SPY ×10 standing in for SPX, and ADR 0019 dropped
it: a scaled stand-in is a simulation rather than a reading, and the index turned out to be
obtainable from a vendor that will quote it — "the Provider cannot quote it" was a fact about moomoo
recorded as a fact about the world. What remains is the part that was always the decision, WHICH
FIELD IS TRUE: on 2026-11-02 SPY's last trade read 755.72 while its own book gave 758.73, stale from
the previous session while the book was current pre-market. So the mid leads and the last is the
fallback.
"""

import math

from pydantic import BaseModel, ConfigDict

from optionality.quote import Quote, round4


class ReferenceReading(BaseModel):
    """What the strip draws: one figure, the field it came from, and the day's move.

    `field` is published rather than kept private so the page can say which number it is showing:
    a mid and a last are different claims, and a figure whose provenance is invisible cannot be
    checked against a broker screen.
    """

    model_config = ConfigDict(frozen=True)
    #: the figure, rounded, or None where neither field arrived
    figure: float | None
    #: "mid_price" | "last_price", "prev_close_price" where a close stands (#492), or None when there is
    #: no figure
    field: str | None
    #: the move against the previous close, as a FRACTION of it, or None. Scale-free by
    #: construction — both sides come from the same field — and left unrounded, where the figure is
    #: rounded to four places: a ratio is about 0.004 and four places would throw away the digits
    #: that make it readable as a percent.
    change: float | None


NOTHING = ReferenceReading(figure=None, field=None, change=None)

#: the fields a Reference's figure may come from, in the order of preference
FIELDS = ("mid_price", "last_price")


def _price(value: object) -> float | None:
    """A quoted price, or None for anything that is not one.

    POSITIVE, not merely finite. An empty book quotes 0 on both sides and `(0 + 0) / 2` is a mid, so
    a Security nobody is quoting yet arrives with `mid_price: 0`, and 0 prints as a price. A genuinely worthless far wing therefore reads as a dash rather than
    as zero, which is the cheaper of the two mistakes: a dash is not a claim.

    `bool` is excluded explicitly, where the TypeScript gets it from `typeof`: moomoo sends booleans
    too (`suspension`), and in Python `isinstance(True, int)` is true.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    return float(value)


#: the field a close that stands is read from, and what `field` then says (#492)
CLOSE_FIELD = "prev_close_price"


def reference_figure(quote: Quote | None, close_stands: bool = False) -> ReferenceReading:
    """One Reference's reading, or nothing at all.

    `close_stands`: whether the previous close stands as the figure where neither a mid nor a last came
    (#492). IB Gateway's index stream outside the regular session sends its close and nothing else —
    measured for SPX on 2026-11-30 — so without it the index is a dash every night while Yahoo's row
    beside it shows that same close. Its `field` says it is the close and its `change` is None: a close
    measured against itself is no move. A price that came always wins. The caller says when, because
    which vendor sends a close alone is not a fact a quote carries.
    """
    if not quote:
        return NOTHING
    previous = _price(quote.get(CLOSE_FIELD))
    for field in FIELDS:
        raw = _price(quote.get(field))
        if raw is None:
            continue
        return ReferenceReading(
            figure=round4(raw),
            field=field,
            # the same field on both sides of the subtraction: a figure taken from the book and a
            # change measured from the last trade would be a pair of numbers that cannot both be true
            change=None if previous is None else (raw - previous) / previous,
        )
    if close_stands and previous is not None:
        return ReferenceReading(figure=round4(previous), field=CLOSE_FIELD, change=None)
    return NOTHING
