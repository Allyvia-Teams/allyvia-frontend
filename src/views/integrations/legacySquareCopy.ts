// Merchant-facing words for the legacy Square page and the wizard's guard.
// Kept apart from the components so a test can hold them to the house style.

export const LEGACY_SQUARE_COPY = {
  notice:
    'This is the older Square connection. It copied your Square data into Allyvia when you connected and does not keep it up to date. Disconnecting keeps everything already imported.',
  expired: 'This older Square connection has expired and can no longer be renewed. Disconnect it to stop using it.',
  alsoOnPos:
    'Square is also connected the new way. Both connections bring in the same Square sales, so they may be counted twice. Disconnect this older one. Disconnecting it may also sign out the new connection; if it does, sign in again from the new connection’s page.',
  disconnectWarning: 'If you connect Square again afterwards, contact us first so your past Square sales are not imported a second time.',
  posAlsoLegacy:
    'Square is also connected to Allyvia the older way. Both connections bring in the same Square sales, so they may be counted twice. Open the older connection and disconnect it.',
  checking: 'Checking your Square connection.',
  statusError: 'We could not check your Square connection. Please try again.',
  wizardBlocked:
    'Square is already connected to Allyvia the older way. Disconnect that connection before connecting Square here, or your Square sales will be counted twice.',
  wizardBlockedAction: 'Open the older connection'
} as const;
