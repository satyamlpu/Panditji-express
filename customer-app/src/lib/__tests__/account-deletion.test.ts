/**
 * The in-app "Delete account" action must hit the authenticated backend
 * deletion endpoint with POST — a path typo here would silently strip the
 * Play-Store-required deletion flow, so we assert the wire call directly.
 */
import { profileService } from "../../services";

function okRes() {
  return { status: 200, ok: true, json: async () => ({ status: "deleted" }) };
}

describe("account deletion service wiring", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("POSTs to the customer account-delete endpoint", async () => {
    const fetchMock = jest.fn(async () => okRes());
    global.fetch = fetchMock as unknown as typeof fetch;

    await profileService.deleteAccount();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/mp/customer/account/delete");
    expect(init.method).toBe("POST");
  });
});
