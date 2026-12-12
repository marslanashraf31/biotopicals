let currentPdfAuthToken: string | null = null;

export function setPdfAuthToken(token: string | null) {
  currentPdfAuthToken = token;
}

export function getPdfAuthToken(): string | null {
  return currentPdfAuthToken;
}
