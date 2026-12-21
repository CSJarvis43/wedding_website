// The guest pages a personal link may open, as /h/<token>/<page>. Empty until a page that
// needs one exists (the address form is the first). Anything else goes to /welcome, so a link
// can't send a guest to an arbitrary path. Mutable so tests can set it.
export const GUEST_PAGES: string[] = []
