/** Namnet på den nedladdade filen: Faktura-7.pdf, Kreditfaktura-8.pdf eller Utkast-12.pdf. */
export function pdfFileName(invoice) {
  if (invoice.status === 'draft') return `Utkast-${invoice.id}.pdf`;
  return `${invoice.is_credit_note ? 'Kreditfaktura' : 'Faktura'}-${invoice.number}.pdf`;
}
