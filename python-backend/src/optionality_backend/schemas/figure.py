"""A figure as the API takes one, held to what a figure can be (`limits.py`, #574): the same bound a stored
row is read by, so nothing accepted here is a row that cannot be read back. Port of
backend/src/schemas/figure.ts.
"""

from ..limits import MAX_CONTRACTS, MAX_FIGURE
from .zod import Int, Number

#: an Entry, an Exit, a strike or a threshold
Figure = Number(min=-MAX_FIGURE, max=MAX_FIGURE)

#: how many contracts a holding is
Contracts = Int(min=1, max=MAX_CONTRACTS)
