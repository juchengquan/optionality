/** How long a read that something waits on may be out before it is given up. The page's reads carry no
 *  limit of their own, and `/monitors` and `/positions` ask no vendor anything: eight seconds is far past
 *  what they take, and as long as the service itself gives a Reference's source. */
export const READ_WAIT_MS = 8_000;

/** What was asked, or a failure in words once `READ_WAIT_MS` has passed without it. Its answer, should
 *  it still come, is nobody's: for a READ only, since a write given up on may have been made. */
export function answered<T>(asked: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(
      () => { reject(new Error(`the service did not answer in ${READ_WAIT_MS / 1000} seconds`)); }, READ_WAIT_MS);
    asked.then(resolve, reject).finally(() => { clearTimeout(late); });
  });
}
