export type WeatherKind = "clear" | "cloud" | "rain" | "mist";
export type Quality = "low" | "medium" | "high";

export type CityWeather = {
  weather: WeatherKind;
  hour: number;
  rain: number;
  fog: number;
  quality: Quality;
};

export const defaultWeather: Omit<CityWeather, "quality"> = {
  weather: "clear",
  hour: 14,
  rain: .62,
  fog: .10,
};

export const weatherNames: Record<WeatherKind, string> = {
  clear: "晴天", cloud: "阴天", rain: "雨天", mist: "晨雾",
};

export const daylightPresets = [
  { hour: 6, name: "清晨" },
  { hour: 9, name: "上午" },
  { hour: 14, name: "下午" },
  { hour: 18, name: "黄昏" },
  { hour: 22, name: "夜间" },
] as const;

export function environmentTime(hour: number) {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function preferredQuality(width: number, cores: number): Quality {
  if (width < 720 || cores < 6) return "low";
  if (width >= 1200 && cores >= 10) return "high";
  return "medium";
}
