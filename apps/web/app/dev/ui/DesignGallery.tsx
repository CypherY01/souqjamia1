// DEC103 (task m2): the design system in /dev/ui: the type scale, the button sizes and icon
// buttons, the three candidate sets of condition colors for the owner to pick (item ق8), the
// Arabic file button, the thin strip and the student badge's info icon.
import { Bell, Heart, ImagePlus, MessageCircle, Send, Store } from "lucide-react";
import { t } from "@souq/i18n";
import { ConditionChip } from "../../../components/ui/Badge";
import { Button, IconButton } from "../../../components/ui/Button";
import { FilePicker } from "../../../components/ui/FilePicker";
import { InfoStrip } from "../../../components/ui/InfoStrip";
import styles from "./page.module.css";

const CONDITIONS = ["new_boxed", "like_new", "good", "fair", "used"] as const;
const PALETTES = [
  { key: "a", label: "dev.design.paletteA" },
  { key: "b", label: "dev.design.paletteB" },
  { key: "c", label: "dev.design.paletteC" },
] as const;
const icon = { size: 20, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;

export function DesignGallery() {
  return (
    <>
      <h3>{t("dev.design.typeTitle")}</h3>
      <ul className={styles.typeScale}>
        <li className={styles.type2xl}>{t("dev.design.type2xl")}</li>
        <li className={styles.typeXl}>{t("dev.design.typeXl")}</li>
        <li className={styles.typeLg}>{t("dev.design.typeLg")}</li>
        <li className={styles.typeBase}>{t("dev.design.typeBase")}</li>
        <li className={styles.typeSm}>{t("dev.design.typeSm")}</li>
        <li className={styles.typeXs}>{t("dev.design.typeXs")}</li>
      </ul>

      <h3>{t("dev.design.sizesTitle")}</h3>
      <div className={styles.row}>
        <Button size="lg">{t("dev.design.sizeLg")}</Button>
        <Button size="md">{t("dev.design.sizeMd")}</Button>
        <Button size="sm">{t("dev.design.sizeSm")}</Button>
      </div>
      <div className={styles.row}>
        <Button variant="secondary" size="lg">
          {t("dev.design.sizeLg")}
        </Button>
        <Button variant="secondary" size="md">
          {t("dev.design.sizeMd")}
        </Button>
        <Button variant="secondary" size="sm">
          {t("dev.design.sizeSm")}
        </Button>
        <Button variant="ghost" size="sm">
          {t("dev.design.sizeSm")}
        </Button>
      </div>
      <div className={styles.row}>
        <IconButton label={t("dev.design.iconMessages")} icon={<MessageCircle {...icon} />} />
        <IconButton label={t("dev.design.iconBell")} icon={<Bell {...icon} />} />
        <IconButton
          label={t("dev.design.iconHeart")}
          icon={<Heart {...icon} />}
          size="sm"
          variant="secondary"
        />
        <IconButton label={t("dev.design.iconSend")} icon={<Send {...icon} />} variant="primary" />
      </div>

      <h3>{t("dev.design.conditionsTitle")}</h3>
      <p className={styles.muted}>{t("dev.design.conditionsNote")}</p>
      {PALETTES.map((palette) => (
        <div key={palette.key} className={styles.palette}>
          <p className={styles.paletteName}>{t(palette.label)}</p>
          <div className={styles.row}>
            {CONDITIONS.map((condition) => (
              <ConditionChip key={condition} condition={condition} palette={palette.key} />
            ))}
          </div>
        </div>
      ))}

      <h3>{t("dev.design.filesTitle")}</h3>
      <div className={styles.row}>
        <FilePicker
          id="dev-file-picker"
          label={t("dev.design.fileButton")}
          icon={<ImagePlus {...icon} />}
          accept="image/jpeg,image/png,image/webp"
          multiple
        />
        <FilePicker
          id="dev-file-picker-icon"
          look="icon"
          label={t("dev.design.fileButton")}
          icon={<ImagePlus {...icon} />}
          accept="image/jpeg,image/png,image/webp"
        />
        <FilePicker
          id="dev-file-picker-disabled"
          label={t("dev.design.fileButton")}
          icon={<ImagePlus {...icon} />}
          disabled
        />
      </div>

      <h3>{t("dev.design.stripTitle")}</h3>
      <InfoStrip
        tone="green"
        icon={<Store size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />}
        actions={
          <Button variant="secondary" size="sm">
            {t("dev.design.stripAction")}
          </Button>
        }
      >
        {t("dev.design.stripText")}
      </InfoStrip>
      <InfoStrip>{t("dev.design.stripNeutral")}</InfoStrip>
    </>
  );
}
