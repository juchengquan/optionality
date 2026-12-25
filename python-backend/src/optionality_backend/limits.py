"""The most a figure in the book may be (#574), written once. Port of backend/src/limits.ts.

The same bound is asked where a figure is typed (`schemas/`, the bot's `/threshold`, a total Entry) and
where a stored row is read (`hydrate.py`), so nothing accepted can be a row that cannot be read back.

Far past anything SPX trades at, and far inside what a double carries exactly: a stored entry of 1e308 was
a number of the right kind, and multiplied by a contract's size it was an infinity that no reply can hold,
which failed every price rather than its own.
"""

#: an Entry, an Exit, a strike and a threshold: at most this, either side of zero
MAX_FIGURE = 1_000_000

#: how many contracts a holding may be
MAX_CONTRACTS = 1_000_000
