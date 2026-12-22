import { useNavigate } from "react-router";
import { paths, type ToolId } from "../../app/paths.ts";
import { ComingSoon } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { tk, ToolLayout } from "./common.tsx";

/** Tools whose engine is not in the web app yet (conversions, OCR, translation…). */
export function ComingSoonTool({ id }: { id: ToolId }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <ToolLayout id={id}>
      <ComingSoon feature={t(tk(id, "title"))} onBack={() => navigate(paths.tools)} />
    </ToolLayout>
  );
}
