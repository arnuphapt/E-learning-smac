// xlsx is loaded on demand: only the Excel imports (tutor bank, live quiz), their template downloads and the results export need it.
export const loadXlsx = async () => {
  const m = await import("xlsx")
  return m.utils ? m : m.default
}
