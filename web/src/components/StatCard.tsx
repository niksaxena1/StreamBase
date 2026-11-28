import { memo, type CSSProperties, type ReactNode } from "react";
import { Sparkline } from "@/components/charts/Sparkline";
import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";

export const StatCard = memo(function StatCard(props: {
  title: string;
  value: ReactNode;
  subtitle?: ReactNode;
  accent?: boolean;
  trend?: "up" | "down" | "neutral";
  trendData?: number[]; // Array of numbers for dynamic sparkline
  accentColor?: string; // Custom accent color (ring and glow)
  /** Sparkline stroke; defaults to accentColor. Use semantic stream green when accent is competitor chrome. */
  sparklineColor?: string;
  distroName?: string | null;
  distroImageUrl?: string | null;
}) {
  const accentColor = props.accentColor ?? "var(--sb-accent)";
  const sparklineColor = props.sparklineColor ?? accentColor;
  const className = "relative overflow-hidden sb-card p-3";
  const accentStyle: CSSProperties | undefined = props.accent
    ? { borderColor: "transparent", boxShadow: `inset 0 0 0 1px ${accentColor}` }
    : undefined;

  return (
    <div className={className} style={accentStyle}>
      <div className="relative z-10 flex h-full flex-col justify-between">
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1">
            <div className="text-[11px] font-medium uppercase tracking-wide opacity-60">
              {props.title}
            </div>
            <div className="mt-1 font-display text-2xl font-bold tracking-tight leading-none">
              {props.value}
            </div>
          </div>

          {/* Distro info in top-right */}
          {(props.distroName || props.distroImageUrl) && (
            <div className="flex items-center gap-1">
              {props.distroImageUrl && (
                <PreviewableArtwork
                  src={props.distroImageUrl}
                  alt={props.distroName || "distro"}
                  width={20}
                  height={20}
                  className="h-5 w-5 rounded object-cover flex-shrink-0"
                  label={props.distroName || "Distro playlist"}
                />
              )}
              {props.distroName && (
                <span className="text-[10px] opacity-60 max-w-[80px] truncate">{props.distroName}</span>
              )}
            </div>
          )}
        </div>

        <div className="mt-2 flex items-end justify-between gap-2">
          {props.subtitle ? (
            <div className="text-xs opacity-60">
              {props.subtitle}
            </div>
          ) : (
            <div />
          )}

          {/* Sparkline Visual */}
          <div className="h-6 w-20 opacity-50">
            <Sparkline mock={false} trend={props.trend || "neutral"} data={props.trendData} color={sparklineColor} />
          </div>
        </div>
      </div>
    </div>
  );
});
