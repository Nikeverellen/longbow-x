// longbow.team: the public, read-only demo of the one screen, on the invented
// Swiss seed data. No login, no button that changes anything. The owner's
// screen, with Build plan, is at /owner behind the password.
import { Screen } from "./screen";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Screen readOnly />;
}
