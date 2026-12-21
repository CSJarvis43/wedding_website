// The guest pages a personal link may open, as /h/<token>/<page>. Add a page here when it has
// a link of its own (the RSVP page will). Anything not listed goes to /welcome, so a link can't
// send a guest to an arbitrary path. Mutable so tests can add a page of their own.
export const GUEST_PAGES: string[] = ['address', 'registry']
