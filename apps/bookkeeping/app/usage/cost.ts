const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const eur = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

/** AI cost as Backoffice reports it, in nano-USD, as dollars: cents, or fractions of them. */
export function formatAiCost(nanoUsd: string): string {
  // Whole cents and below fit a number exactly well past any month's cost.
  return usd.format(Number(BigInt(nanoUsd)) / 1_000_000_000);
}

/** Transcription's cost as Backoffice records it, at Reson8's price in nano-EUR, as euros. */
export function formatTranscriptionCost(nanoEur: string): string {
  return eur.format(Number(BigInt(nanoEur)) / 1_000_000_000);
}
