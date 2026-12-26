// Keep web tokens in memory so a reload or closed tab ends the browser session.
let token: string | null = null;

export async function readToken(): Promise<string | null> {
  return token;
}

export async function writeToken(value: string): Promise<void> {
  token = value;
}

export async function removeToken(): Promise<void> {
  token = null;
}
