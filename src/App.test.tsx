// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

vi.mock("./components/CalculatorPage", () => ({ default: () => <div>Calculator dashboard loaded</div> }));
vi.mock("./components/CompareLoansPage", () => ({ default: () => <div>Comparison dashboard loaded</div> }));
vi.mock("./components/VariableScenariosPage", () => ({ default: () => <div>Variable dashboard loaded</div> }));
vi.mock("./components/PaymentScenariosPage", () => ({ default: () => <div>Payment dashboard loaded</div> }));
vi.mock("./components/RefinancePage", () => ({ default: () => <div>Refinance dashboard loaded</div> }));

const dashboards = [
  ["calculator", "Amortization Calculator", "Calculator dashboard loaded"],
  ["compareLoans", "Compare Loans", "Comparison dashboard loaded"],
  ["scenarios", "Variable Scenarios", "Variable dashboard loaded"],
  ["paymentScenarios", "Payment Scenarios", "Payment dashboard loaded"],
  ["refinance", "Refinance Scenarios", "Refinance dashboard loaded"],
];

const account = { id: "42", email: "local@example.com", isPremium: true, premiumUntil: null };
const fetchMock = vi.fn<typeof fetch>();
let signedIn: boolean;

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  signedIn = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    switch (String(input)) {
      case "/api/auth/me":
        return signedIn
          ? jsonResponse({ authenticated: true, user: account })
          : jsonResponse({ error: "Authentication required" }, 401);
      case "/api/auth/register":
        return jsonResponse({ success: true }, 201);
      case "/api/auth/login":
        signedIn = true;
        return jsonResponse({ success: true });
      case "/api/auth/logout":
        signedIn = false;
        return jsonResponse({ success: true });
      default:
        throw new Error(`Unexpected request: ${input}`);
    }
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function enterCredentials(registering: boolean) {
  fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: "Local@Example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "LocalPassword123" } });
  if (registering) {
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "LocalPassword123" } });
  }
  fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: registering ? "Create Local Account" : "Sign In" }));
}

describe("local dashboard accounts", () => {
  it.each(dashboards)("gates bookmarked %s before mounting its dashboard", async (page, title, loadedText) => {
    window.history.replaceState({}, "", `/?page=${page}`);
    const view = render(<App />);

    await screen.findByRole("heading", { name: "Create Local Account" });
    expect(screen.getByText(`A local account is required to open ${title}.`, { exact: false })).toBeTruthy();
    expect(screen.getByText("Local to this self-hosted instance.")).toBeTruthy();
    expect(screen.queryByText(loadedText)).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me"]);

    // Refreshing a signed-out dashboard keeps both the gate and destination.
    view.unmount();
    render(<App />);
    await screen.findByRole("heading", { name: "Create Local Account" });
    expect(new URLSearchParams(window.location.search).get("page")).toBe(page);
    expect(screen.queryByText(loadedText)).toBeNull();
  });

  it("gates sidebar navigation while keeping public content available", async () => {
    render(<App />);
    await screen.findByRole("button", { name: "Start Planning" });
    expect(screen.queryByRole("heading", { name: "Create Local Account" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Compare Loans" }));
    await screen.findByRole("heading", { name: "Create Local Account" });
    expect(screen.queryByText("Comparison dashboard loaded")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Knowledge Base" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Create Local Account" })).toBeNull());
    expect(new URLSearchParams(window.location.search).get("page")).toBe("kb");
  });

  it.each(dashboards)("signs up and opens the requested %s dashboard", async (page, _title, loadedText) => {
    window.history.replaceState({}, "", `/?page=${page}`);
    const view = render(<App />);
    await screen.findByRole("heading", { name: "Create Local Account" });
    enterCredentials(true);

    await screen.findByText(loadedText);
    expect(new URLSearchParams(window.location.search).get("page")).toBe(page);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/me", "/api/auth/register", "/api/auth/login", "/api/auth/me",
    ]);
    const registerBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(registerBody.email).toBe("local@example.com");
    expect(registerBody.confirmPassword).toBe("LocalPassword123");

    view.unmount();
    render(<App />);
    await screen.findByText(loadedText);
    expect(screen.queryByRole("heading", { name: "Create Local Account" })).toBeNull();
  });

  it("returns existing local accounts to the selected dashboard after sign-in", async () => {
    window.history.replaceState({}, "", "/?page=refinance");
    render(<App />);
    await screen.findByRole("heading", { name: "Create Local Account" });
    fireEvent.click(screen.getByRole("button", { name: "Already have a local account? Sign In" }));
    enterCredentials(false);

    await screen.findByText("Refinance dashboard loaded");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/auth/register")).toBe(false);
  });

  it("keeps the gate closed if post-signup session verification fails", async () => {
    window.history.replaceState({}, "", "/?page=paymentScenarios");
    const defaultImplementation = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === "/api/auth/me") return jsonResponse({}, 401);
      return defaultImplementation(input, init);
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Create Local Account" });
    enterCredentials(true);

    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("Could not verify your local session");
    expect(screen.getByRole("status").textContent).toContain("Your local account was created");
    expect(screen.queryByText("Payment dashboard loaded")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("page")).toBe("paymentScenarios");
  });

  it("shows registration errors without signing in or opening the dashboard", async () => {
    window.history.replaceState({}, "", "/?page=calculator");
    const defaultImplementation = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => String(input) === "/api/auth/register"
      ? jsonResponse({ error: "Email already in use" }, 409)
      : defaultImplementation(input, init));
    render(<App />);
    await screen.findByRole("heading", { name: "Create Local Account" });
    enterCredentials(true);

    expect((await screen.findByRole("alert")).textContent).toContain("Email already in use");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/auth/login")).toBe(false);
    expect(screen.queryByText("Calculator dashboard loaded")).toBeNull();
  });
});