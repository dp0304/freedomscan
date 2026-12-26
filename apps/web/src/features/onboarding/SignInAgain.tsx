import { Button, Dialog } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { SignInForm } from "./SignInForm.tsx";

/**
 * Over whatever is open when the server doesn't know the session any more. Nothing below it is lost: an upload that was
 * stopped, a dialog with a name in it, can be sent again afterwards.
 */
export function SignInAgain() {
  const { t } = useI18n();
  const { session, expired, signIn, signOut } = useServices();
  if (!expired || !session) return null;
  const { email, phone } = session.session.account;
  return (
    <Dialog open onClose={() => {}} dismissible={false} size="sm" title={t("onboard.againTitle")} description={t("onboard.againBody", { host: new URL(session.serverUrl).host })}>
      <SignInForm again={{ serverUrl: session.serverUrl, target: email ?? phone ?? "" }} onSignedIn={signIn} />
      <div className="signin-more">
        <Button variant="text" size="sm" onClick={() => void signOut()}>
          {t("onboard.signOut")}
        </Button>
      </div>
    </Dialog>
  );
}
