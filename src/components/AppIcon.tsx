import React, { useId } from "react";

export const BUILTIN_ICONS = [
  { key: "jellyfin", label: "Jellyfin" },
  { key: "youtube", label: "YouTube" },
  { key: "casaos", label: "CasaOS" },
  { key: "tv", label: "TV / Media" },
  { key: "film", label: "Cinema" },
  { key: "music", label: "Musica" },
  { key: "gamepad", label: "Giochi" },
  { key: "globe", label: "Web App" },
  { key: "terminal", label: "Comando" },
  { key: "server", label: "Server" },
] as const;

interface AppIconProps {
  icon: string;
  className?: string;
}

export const AppIcon: React.FC<AppIconProps> = React.memo(
  ({ icon, className = "w-14 h-14" }) => {
    const uid = useId();
    const jfGradId = `${uid}-jf`;
    const casaGradId = `${uid}-casa`;
    const key = icon.trim().toLowerCase();

    if (
      icon.startsWith("http://") ||
      icon.startsWith("https://") ||
      icon.startsWith("data:")
    ) {
      return (
        <img
          src={icon}
          alt=""
          className={`${className} object-contain rounded-xl`}
          loading="lazy"
        />
      );
    }

    switch (key) {
      case "jellyfin":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id={jfGradId}
                x1="10"
                y1="8"
                x2="54"
                y2="56"
                gradientUnits="userSpaceOnUse"
              >
                <stop stopColor="#AA5CC3" />
                <stop offset="1" stopColor="#00A4DC" />
              </linearGradient>
            </defs>
            <path
              d="M32 6C21.5 6 7 34.5 11.5 44.5C15.5 53.5 48.5 53.5 52.5 44.5C57 34.5 42.5 6 32 6ZM32 42.5C25.5 42.5 21 41.2 19.6 38.2C18 34.7 25.7 19.5 32 19.5C38.3 19.5 46 34.7 44.4 38.2C43 41.2 38.5 42.5 32 42.5Z"
              fill={`url(#${jfGradId})`}
            />
            <path
              d="M32 25.5C28.8 25.5 24.5 33.8 25.5 36.2C26.4 38.2 37.6 38.2 38.5 36.2C39.5 33.8 35.2 25.5 32 25.5Z"
              fill="#FFFFFF"
              fillOpacity="0.92"
            />
          </svg>
        );

      case "youtube":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <rect x="6" y="14" width="52" height="36" rx="11" fill="#FF1E2D" />
            <path d="M27 24.5L42 32L27 39.5V24.5Z" fill="#FFFFFF" />
          </svg>
        );

      case "casaos":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id={casaGradId}
                x1="8"
                y1="12"
                x2="56"
                y2="54"
                gradientUnits="userSpaceOnUse"
              >
                <stop stopColor="#38BDF8" />
                <stop offset="1" stopColor="#2563EB" />
              </linearGradient>
            </defs>
            <path
              d="M12 31L32 14L52 31V50C52 52.2 50.2 54 48 54H16C13.8 54 12 52.2 12 50V31Z"
              fill={`url(#${casaGradId})`}
            />
            <rect
              x="24"
              y="34"
              width="16"
              height="12"
              rx="3"
              fill="#FFFFFF"
              fillOpacity="0.92"
            />
            <circle cx="29" cy="40" r="1.8" fill="#2563EB" />
            <circle cx="35" cy="40" r="1.8" fill="#2563EB" />
          </svg>
        );

      case "tv":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <rect
              x="8"
              y="14"
              width="48"
              height="32"
              rx="6"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <path
              d="M22 52H42"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <path
              d="M32 46V52"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <path d="M28 24L39 30L28 36V24Z" fill="currentColor" />
          </svg>
        );

      case "film":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <rect
              x="10"
              y="14"
              width="44"
              height="36"
              rx="6"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <path
              d="M20 14V50M44 14V50M10 26H20M10 38H20M44 26H54M44 38H54"
              stroke="currentColor"
              strokeWidth="3"
            />
            <path d="M29 27L38 32L29 37V27Z" fill="currentColor" />
          </svg>
        );

      case "music":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <path
              d="M24 44V19L48 14V39"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="19" cy="45" r="6" fill="currentColor" />
            <circle cx="43" cy="40" r="6" fill="currentColor" />
          </svg>
        );

      case "gamepad":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <path
              d="M16 22H48C53.5 22 57 26.5 56 32L53.5 44C52.8 47.2 49.5 49 46.5 47.8L39.5 44H24.5L17.5 47.8C14.5 49 11.2 47.2 10.5 44L8 32C7 26.5 10.5 22 16 22Z"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <path
              d="M21 29V37M17 33H25"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <circle cx="42" cy="30.5" r="2.2" fill="currentColor" />
            <circle cx="47" cy="34.5" r="2.2" fill="currentColor" />
          </svg>
        );

      case "terminal":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <rect
              x="8"
              y="13"
              width="48"
              height="38"
              rx="7"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <path
              d="M19 26L27 32L19 38"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M32 38H45"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          </svg>
        );

      case "server":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <rect
              x="10"
              y="12"
              width="44"
              height="17"
              rx="5"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <rect
              x="10"
              y="35"
              width="44"
              height="17"
              rx="5"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <circle cx="19" cy="20.5" r="2.5" fill="currentColor" />
            <circle cx="19" cy="43.5" r="2.5" fill="currentColor" />
            <path
              d="M32 20.5H45M32 43.5H45"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
        );

      case "globe":
        return (
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className={className}
            aria-hidden="true"
          >
            <circle
              cx="32"
              cy="32"
              r="21"
              stroke="currentColor"
              strokeWidth="3.5"
            />
            <ellipse
              cx="32"
              cy="32"
              rx="10"
              ry="21"
              stroke="currentColor"
              strokeWidth="3"
            />
            <path
              d="M12 26H52M12 38H52"
              stroke="currentColor"
              strokeWidth="3"
            />
          </svg>
        );

      default:
        return (
          <span
            className={`${className} inline-flex items-center justify-center text-4xl font-semibold leading-none`}
            aria-hidden="true"
          >
            {icon.slice(0, 2)}
          </span>
        );
    }
  }
);

AppIcon.displayName = "AppIcon";
