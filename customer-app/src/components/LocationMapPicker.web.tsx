/**
 * Web variant: react-native-maps has no web support, so we never import it here
 * (Metro resolves this `.web` file for the web bundle). The checkout still works
 * from the typed address; the pin map is simply shown as a placeholder.
 */
import type { Coord } from "../lib/location";
import { MapPlaceholder } from "./MapPlaceholder";

export function LocationMapPicker({
  height = 200,
}: {
  value: Coord;
  onChange: (c: Coord) => void;
  label?: string | null;
  height?: number;
}) {
  return (
    <MapPlaceholder
      height={height}
      title="Map not available on web"
      body="Open the app on your phone to drop a precise pin; your typed address is used here."
    />
  );
}
