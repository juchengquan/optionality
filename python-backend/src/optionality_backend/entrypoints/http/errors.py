"""The error shape the dashboard already parses (ADR 0009, phase 5). Port of
backend/src/entrypoints/http/errors.ts.

`{"detail": "..."}`, which FastAPI's HTTPException rendered for the old Python and the frontend reads
on every failure path. Not a style choice: changing the shape would break every error message the
dashboard shows. A route RAISES one of these; `app.py` answers it.

**Where the Python differs, and why.** Nothing to translate: FastAPI's `HTTPException` is the shape
the TypeScript rebuilt by hand on top of Hono's, which renders a bare string.
"""

from collections.abc import Awaitable, Callable

from fastapi import HTTPException
from optionality.quote import Batch

from ...ports import ProviderClient, QuoteFetcher


def http_error(status: int, detail: str) -> HTTPException:
    return HTTPException(status_code=status, detail=detail)


def not_found(what: str) -> HTTPException:
    return http_error(404, f"{what} not found")


def provider_failed(name: str, err: BaseException) -> HTTPException:
    """A market-data route whose one bounded call failed: 502, naming the Provider that failed.

    502 rather than 500 because the fault is upstream — the service worked and the gateway did not.
    The NAME is the point of putting this here: both market-data routes wrote "OpenD call failed"
    whatever `OPTIONALITY_PROVIDER` said, and the dashboard prints this `detail` verbatim. ADR 0018
    corrected the same leak in `verifyContracts`, and the sweeper's degraded default; two copies of the
    sentence is how it survived in a third place.
    """
    return http_error(502, provider_failed_words(name, err))


class _ProviderCallFailed(Exception):
    """The call to the Provider failed, as distinct from anything of this service's own that failed around it.
    It says what the call's own error said, which is what `holding_values` keeps of it (#387)."""


async def asking_provider[T](provider: ProviderClient, work: Callable[[QuoteFetcher], Awaitable[T]]) -> T:
    """Work that makes the Provider's one bounded call, through the fetcher it is handed: 502 naming the
    Provider where that CALL failed, and any other failure left to be what it is, our own fault, which
    `app.py` logs and answers with 500 (#572). Both market-data routes caught everything here, so a stored
    row or a reply of ours that would not read was said as "moomoo call failed", and the owner looked at the
    wrong machine. Mirrors `errors.ts`."""

    async def fetch_quotes(codes: list[str]) -> Batch:
        try:
            return await provider.fetch_quotes(codes)
        except Exception as err:
            raise _ProviderCallFailed(str(err)) from err

    try:
        return await work(fetch_quotes)
    except _ProviderCallFailed as err:
        raise provider_failed(provider.name, err) from err


def provider_failed_words(name: str, err: BaseException | str) -> str:
    """The sentence alone, for where a failed call is said beside the figures rather than as the answer:
    out of the session `/positions/values` gives each holding the call would have priced this as its
    `valued_reason` (#387). One sentence, so the two cannot drift. Mirrors `errors.ts`."""
    return f"{name} call failed: {err}"
