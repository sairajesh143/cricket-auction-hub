export const ALL_COUNTRIES = [
  "India", "Australia", "England", "South Africa", "New Zealand",
  "West Indies", "Pakistan", "Sri Lanka", "Bangladesh", "Afghanistan",
  "Ireland", "Zimbabwe", "Netherlands", "Scotland", "Namibia",
  "Nepal", "USA", "UAE", "Oman", "Canada", "Kenya", "Hong Kong",
  "Singapore", "Papua New Guinea", "Italy", "Germany", "Japan",
  "Malaysia", "Bermuda", "Jersey", "Uganda"
].sort((a, b) => (a === "India" ? -1 : b === "India" ? 1 : a.localeCompare(b)));

export function isOverseasCountry(country: string): boolean {
  return country.trim().toLowerCase() !== "india";
}
