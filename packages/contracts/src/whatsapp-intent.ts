// A whole-message instruction only. "Stop my order" is a service request.
export function stopsOffers(text: string) {
  return /^(?:stop(?: all| offers| messages)?|unsubscribe|opt[ -]?out|no (?:more )?(?:offers|messages)|बंद(?: करें| करो)?|ऑफर बंद करें|मैसेज मत भेजो|band karo)[.!।\s]*$/iu.test(
    text.trim(),
  );
}
