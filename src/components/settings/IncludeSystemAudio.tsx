import React from "react";
import { useTranslation } from "react-i18next";
import { ToggleSwitch } from "../ui/ToggleSwitch";
import { useSettings } from "../../hooks/useSettings";

interface IncludeSystemAudioProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
}

/** Bhron fork: dictation also transcribes what the computer is playing. */
export const IncludeSystemAudio: React.FC<IncludeSystemAudioProps> = React.memo(
  ({ descriptionMode = "tooltip", grouped = false }) => {
    const { t } = useTranslation();
    const { getSetting, updateSetting, isUpdating } = useSettings();

    return (
      <ToggleSwitch
        checked={getSetting("include_system_audio") ?? false}
        onChange={(enabled) => updateSetting("include_system_audio", enabled)}
        isUpdating={isUpdating("include_system_audio")}
        label={t("settings.sound.includeSystemAudio.label")}
        description={t("settings.sound.includeSystemAudio.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      />
    );
  },
);
