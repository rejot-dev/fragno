import { Button } from "@fragno-private/design-system/controls/button";
import { Field } from "@fragno-private/design-system/controls/field";
import { Input } from "@fragno-private/design-system/controls/input";
import { useState } from "react";
import { useNavigate } from "react-router";

import { authClient } from "./auth-client";

/** Signs in, or signs up with a name, then continues to `returnTo`. */
export function CredentialsForm({
  mode,
  returnTo,
}: {
  mode: "sign-in" | "sign-up";
  returnTo: string;
}) {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(form: FormData) {
    setPending(true);
    setError(null);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    try {
      const result =
        mode === "sign-in"
          ? await authClient.signIn.email({ email, password })
          : await authClient.signUp.email({ email, password, name: String(form.get("name")) });
      if (result.error) {
        setError(result.error.message ?? "That didn't work. Please try again.");
        return;
      }
      await navigate(returnTo);
    } catch {
      setError("The CRM could not be reached. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    // POST, so a submission before the page hydrates never puts the password in the URL.
    <form
      method="post"
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      {mode === "sign-up" && (
        <Field label="Name">
          <Input name="name" autoComplete="name" required />
        </Field>
      )}
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password">
        <Input
          name="password"
          type="password"
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          minLength={8}
          required
        />
      </Field>
      {error && (
        <p role="alert" className="muted">
          {error}
        </p>
      )}
      <Button variant="solid" type="submit" disabled={pending}>
        {mode === "sign-in" ? "Sign in" : "Create account"}
      </Button>
    </form>
  );
}
