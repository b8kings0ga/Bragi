import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function strokeWidth(props: IconProps): string | number {
  return props.strokeWidth ?? 1.7;
}

function IconBase({ children, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" focusable="false" xmlns="http://www.w3.org/2000/svg" {...props}>
      {children}
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M9 21H7C4.79086 21 3 19.2091 3 17V10.7076C3 9.30887 3.73061 8.01175 4.92679 7.28679L9.92679 4.25649C11.2011 3.48421 12.7989 3.48421 14.0732 4.25649L19.0732 7.28679C20.2694 8.01175 21 9.30887 21 10.7076V17C21 19.2091 19.2091 21 17 21H15M9 21V17C9 15.3431 10.3431 14 12 14V14C13.6569 14 15 15.3431 15 17V21M9 21H15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function LogIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M9 16V10C9 8.89543 9.89543 8 11 8H13C14.1046 8 15 8.89543 15 10V16L13.1094 14.7396C12.4376 14.2917 11.5624 14.2917 10.8906 14.7396L9 16Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function WorldIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 12.5L8 14.5L7 18L8 21" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 20.5L16.5 18L14 17V13.5L17 12.5L21.5 13" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 5.5L18.5 7L15 7.5V10.5L17.5 9.5H19.5L21.5 10.5" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 10.5L5 8.5L7.5 8L9.5 5L8.5 3" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function ProfileIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M12 13C14.2091 13 16 11.2091 16 9C16 6.79086 14.2091 5 12 5C9.79086 5 8 6.79086 8 9C8 11.2091 9.79086 13 12 13Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 20C5.8 16.9 8.35 15 12 15C15.65 15 18.2 16.9 19 20" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function ScanQrIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M15 12L15 15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 3V6" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 12L18 15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 18L21 18" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 21H21" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 12H9" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 6.01111L6.01 6" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 12.0111L12.01 12" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 12.0111L3.01 12" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 9.01111L12.01 9" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 15.0111L12.01 15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 21.0111L15.01 21" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 21.0111L12.01 21" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 12.0111L21.01 12" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 15.0111L21.01 15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 6.01111L18.01 6" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9 3.6V8.4C9 8.73137 8.73137 9 8.4 9H3.6C3.26863 9 3 8.73137 3 8.4V3.6C3 3.26863 3.26863 3 3.6 3H8.4C8.73137 3 9 3.26863 9 3.6Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 3.6V8.4C21 8.73137 20.7314 9 20.4 9H15.6C15.2686 9 15 8.73137 15 8.4V3.6C15 3.26863 15.2686 3 15.6 3H20.4C20.7314 3 21 3.26863 21 3.6Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 18.0111L6.01 18" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9 15.6V20.4C9 20.7314 8.73137 21 8.4 21H3.6C3.26863 21 3 20.7314 3 20.4V15.6C3 15.2686 3.26863 15 3.6 15H8.4C8.73137 15 9 15.2686 9 15.6Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function SearchIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M11 19C15.4183 19 19 15.4183 19 11C19 6.58172 15.4183 3 11 3C6.58172 3 3 6.58172 3 11C3 15.4183 6.58172 19 11 19Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function NavArrowRightIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M9 6L15 12L9 18" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function NavArrowLeftIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M15 6L9 12L15 18" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function MapIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M9 18L3 21V6L9 3M9 18L15 21M9 18V3M15 21L21 18V3L15 6M15 21V6M15 6L9 3" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function PhoneIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M5.5 4.5L8.2 3.5L11 9L9.2 10.3C10.2 12.4 11.8 14 13.9 15L15.2 13.2L20.5 16L19.5 18.7C19.1 19.8 18 20.4 16.9 20.1C10.1 18.4 5.6 13.9 3.9 7.1C3.6 6 4.4 4.9 5.5 4.5Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function MailIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M4 6H20V18H4V6Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 7L12 13L20 7" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function InternetIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M12 21C16.9706 21 21 16.9706 21 12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 16.9706 7.02944 21 12 21Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.5 12H20.5" stroke="currentColor" strokeWidth={width} strokeLinecap="round" />
      <path d="M12 3C14 5.2 15 8.2 15 12C15 15.8 14 18.8 12 21C10 18.8 9 15.8 9 12C9 8.2 10 5.2 12 3Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 17L20.5 20.5" stroke="currentColor" strokeWidth={width} strokeLinecap="round" />
    </IconBase>
  );
}

export function AirplaneIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M3 11.5L21 4L14 21L10.5 13.5L3 11.5Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.5 13.5L21 4" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function GraduationCapIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M3 9L12 4L21 9L12 14L3 9Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7 11.5V16C8.6 18 15.4 18 17 16V11.5" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 9V15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" />
    </IconBase>
  );
}

export function InfoIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 10V17" stroke="currentColor" strokeWidth={width} strokeLinecap="round" />
      <path d="M12 7.01L12.01 6.99889" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function PinIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M14 3L21 10L17 11L12 16L11 21L3 13L8 12L13 7L14 3Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}

export function MicIcon(props: IconProps) {
  const width = strokeWidth(props);
  return (
    <IconBase {...props}>
      <path d="M12 14C13.6569 14 15 12.6569 15 11V6C15 4.34315 13.6569 3 12 3C10.3431 3 9 4.34315 9 6V11C9 12.6569 10.3431 14 12 14Z" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 10.5V11C5 14.866 8.13401 18 12 18C15.866 18 19 14.866 19 11V10.5" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 18V21" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9 21H15" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </IconBase>
  );
}
