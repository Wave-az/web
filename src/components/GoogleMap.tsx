import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  forwardRef,
} from "react";
import { GoogleMap, useJsApiLoader } from "@react-google-maps/api";

const containerStyle = {
  width: "100%",
  height: "100%",
};

export interface PolygonData {
  id: string;
  polygon: google.maps.Polygon;
  name: string;
  type: "polygon" | "rectangle" | "circle" | "country";
  center?: { lat: number; lng: number };
  coordinates?: Array<{ lat: number; lng: number }>;
}

interface GoogleMapComponentProps {
  center?: { lat: number; lng: number };
  zoom?: number;
  onPolygonComplete?: (polygonData: PolygonData) => void;
  onPolygonsUpdate?: (polygons: PolygonData[]) => void;
  onPolygonClick?: (polygonData: PolygonData) => void;
  selectedPolygonId?: string | null;
  // Fill color per polygon ID, e.g. from its suitability score
  polygonFillColors?: Record<string, string>;
  searchQuery?: string;
  drawingMode?: "polygon" | "rectangle" | "circle" | null;
  onMapLoaded?: (isLoaded: boolean) => void;
  mapTypeId?: "roadmap" | "satellite" | "terrain" | "hybrid";
}

export interface GoogleMapComponentRef {
  setDrawingMode: (mode: "polygon" | "rectangle" | "circle" | null) => void;
  clearPolygons: () => void;
  removePolygon: (id: string) => void;
  getPolygons: () => PolygonData[];
  zoomIn: () => void;
  zoomOut: () => void;
  fitPolygonBounds: (polygonId: string) => void;
  updatePolygonName: (polygonId: string, newName: string) => void;
  createPolygonFromCoordinates: (
    coords: Array<{ lat: number; lng: number }>,
    name?: string
  ) => void;
}

// The "drawing" library (DrawingManager) was removed from the Maps JavaScript API
// in v3.65, so shapes are drawn with our own click handlers below.
const libraries: ("places" | "geometry")[] = ["places", "geometry"];

type DrawMode = "polygon" | "rectangle" | "circle";

const SHAPE_STYLE = {
  strokeColor: "#FF0000",
  strokeOpacity: 0.8,
  strokeWeight: 2,
  fillColor: "#FF0000",
  fillOpacity: 0.35,
};

const DRAW_HINTS: Record<DrawMode, string> = {
  polygon:
    "Click to add points. Double-click or press Enter to finish. Esc to cancel.",
  rectangle: "Click one corner, then the opposite corner. Esc to cancel.",
  circle: "Click the center, then click to set the radius. Esc to cancel.",
};

export const GoogleMapComponent = forwardRef<
  GoogleMapComponentRef,
  GoogleMapComponentProps
>(
  (
    {
      center = { lat: 39.9261, lng: 47.7469 },
      zoom = 8,
      onPolygonComplete,
      onPolygonsUpdate,
      onPolygonClick,
      selectedPolygonId,
      polygonFillColors,
      searchQuery,
      drawingMode,
      onMapLoaded,
      mapTypeId = "roadmap",
    },
    ref
  ) => {
    const { isLoaded } = useJsApiLoader({
      id: "google-map-script",
      googleMapsApiKey:
        import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "YOUR_GOOGLE_MAPS_API_KEY",
      libraries,
    });

    // Notify parent when map is loaded
    useEffect(() => {
      if (onMapLoaded) {
        onMapLoaded(isLoaded);
      }
    }, [isLoaded, onMapLoaded]);

    const [map, setMap] = useState<google.maps.Map | null>(null);
    const [initialCenter] = useState<{ lat: number; lng: number }>(center);
    const [polygons, setPolygons] = useState<PolygonData[]>([]);
    const [activeDrawMode, setActiveDrawMode] = useState<DrawMode | null>(
      null
    );
    const polygonsRef = useRef<PolygonData[]>([]);
    useEffect(() => {
      polygonsRef.current = polygons;
    }, [polygons]);
    const geocoderRef = useRef<google.maps.Geocoder | null>(null);
    const polygonIdCounter = useRef(0);
    const mapInitializedRef = useRef(false);

    const onLoad = useCallback(
      (mapInstance: google.maps.Map) => {
        setMap(mapInstance);
        geocoderRef.current = new google.maps.Geocoder();
        mapInitializedRef.current = true;
        // Set initial map type
        mapInstance.setMapTypeId(mapTypeId);
      },
      [mapTypeId]
    );

    const onUnmount = useCallback(() => {
      setMap(null);
    }, []);

    // Calculate center of polygon for lat/lng callback
    const getPolygonCenter = useCallback(
      (
        polygon: google.maps.Polygon
      ): { lat: number; lng: number } | undefined => {
        const paths = polygon.getPath();
        if (!paths) return undefined;

        let latSum = 0;
        let lngSum = 0;
        let count = 0;

        paths.forEach((latLng) => {
          latSum += latLng.lat();
          lngSum += latLng.lng();
          count++;
        });

        if (count === 0) return undefined;
        return { lat: latSum / count, lng: lngSum / count };
      },
      []
    );

    // Get all coordinates from a polygon
    const getPolygonCoordinates = useCallback(
      (polygon: google.maps.Polygon): Array<{ lat: number; lng: number }> => {
        const paths = polygon.getPath();
        if (!paths) return [];

        const coords: Array<{ lat: number; lng: number }> = [];
        paths.forEach((latLng) => {
          coords.push({ lat: latLng.lat(), lng: latLng.lng() });
        });
        return coords;
      },
      []
    );

    // Calculate polygon area in hectares
    const calculatePolygonArea = useCallback(
      (polygon: google.maps.Polygon): number => {
        const paths = polygon.getPath();
        if (!paths || paths.getLength() < 3) return 0;

        // Convert path to LatLng array for geometry calculation
        const latLngArray: google.maps.LatLng[] = [];
        paths.forEach((latLng) => {
          latLngArray.push(latLng);
        });

        // Use Google Maps Geometry library to calculate area in square meters
        // Then convert to hectares (1 hectare = 10,000 square meters)
        const areaInSquareMeters =
          google.maps.geometry.spherical.computeArea(latLngArray);
        const areaInHectares = areaInSquareMeters / 10000;

        return areaInHectares;
      },
      []
    );

    // Update polygon styles based on selection
    useEffect(() => {
      polygons.forEach((polyData) => {
        const fill = polygonFillColors?.[polyData.id];
        if (polyData.id === selectedPolygonId) {
          polyData.polygon.setOptions({
            strokeColor: "#0000FF",
            strokeWeight: 3,
            fillColor: fill ?? "#0000FF",
            fillOpacity: fill ? 0.5 : 0.4,
          });
        } else {
          polyData.polygon.setOptions({
            strokeColor: fill ?? "#FF0000",
            strokeWeight: 2,
            fillColor: fill ?? "#FF0000",
            fillOpacity: fill ? 0.45 : 0.35,
          });
        }
      });
    }, [selectedPolygonId, polygons, polygonFillColors]);

    // Handle polygon complete from drawing manager
    const onDrawingComplete = useCallback(
      (
        polygon: google.maps.Polygon,
        type: "polygon" | "rectangle" | "circle" = "polygon",
        name?: string
      ) => {
        // Calculate area and validate (max 1000 hectares)
        const areaInHectares = calculatePolygonArea(polygon);

        if (areaInHectares > 1000) {
          // Remove the polygon from map
          polygon.setMap(null);

          // Show error message
          window.alert(
            `Polygon area (${areaInHectares.toFixed(
              2
            )} ha) exceeds the maximum allowed size of 1000 hectares. Please draw a smaller polygon.`
          );

          return;
        }

        const center = getPolygonCenter(polygon);
        const coords = getPolygonCoordinates(polygon);
        const id = `polygon-${++polygonIdCounter.current}`;
        const polygonData: PolygonData = {
          id,
          polygon,
          name:
            name ||
            `${type.charAt(0).toUpperCase() + type.slice(1)} ${
              polygonIdCounter.current
            }`,
          type,
          center,
          coordinates: coords,
        };

        // Make polygon clickable
        polygon.setOptions({ clickable: true });

        // Add click listener
        google.maps.event.addListener(polygon, "click", () => {
          if (onPolygonClick) {
            onPolygonClick(polygonData);
          }
        });

        setPolygons((prev) => {
          // Check if polygon with this ID already exists to prevent duplicates
          if (prev.some((p) => p.id === id)) {
            return prev;
          }
          const updated = [...prev, polygonData];
          if (onPolygonsUpdate) {
            onPolygonsUpdate(updated);
          }
          return updated;
        });

        if (onPolygonComplete) {
          onPolygonComplete(polygonData);
        }
      },
      [
        onPolygonComplete,
        getPolygonCenter,
        getPolygonCoordinates,
        onPolygonsUpdate,
        onPolygonClick,
        calculatePolygonArea,
      ]
    );

    // Expose methods to parent component
    useImperativeHandle(
      ref,
      () => ({
        updatePolygonName: (polygonId: string, newName: string) => {
          setPolygons((prev) => {
            const polygon = prev.find((p) => p.id === polygonId);
            if (polygon) {
              polygon.name = newName;
            }
            return prev;
          });
        },
        setDrawingMode: (mode: DrawMode | null) => {
          setActiveDrawMode(mode);
        },
        clearPolygons: () => {
          setPolygons((prev) => {
            prev.forEach((poly) => poly.polygon.setMap(null));
            const empty: PolygonData[] = [];
            if (onPolygonsUpdate) {
              onPolygonsUpdate(empty);
            }
            return empty;
          });
        },
        removePolygon: (id: string) => {
          setPolygons((prev) => {
            const filtered = prev.filter((poly) => {
              if (poly.id === id) {
                poly.polygon.setMap(null);
                return false;
              }
              return true;
            });
            if (onPolygonsUpdate) {
              onPolygonsUpdate(filtered);
            }
            return filtered;
          });
        },
        getPolygons: () => polygons,
        zoomIn: () => {
          if (map) {
            const currentZoom = map.getZoom() || 8;
            map.setZoom(currentZoom + 1);
          }
        },
        zoomOut: () => {
          if (map) {
            const currentZoom = map.getZoom() || 8;
            map.setZoom(currentZoom - 1);
          }
        },
        fitPolygonBounds: (polygonId: string) => {
          if (!map) return;
          const polygonData = polygons.find((p) => p.id === polygonId);
          if (polygonData) {
            const bounds = new google.maps.LatLngBounds();
            const paths = polygonData.polygon.getPath();
            if (paths && paths.getLength() > 0) {
              paths.forEach((latLng) => {
                bounds.extend(latLng);
              });
              // Add padding to ensure polygon is fully visible
              const padding = { top: 50, right: 50, bottom: 50, left: 50 };
              map.fitBounds(bounds, padding);
            }
          }
        },
        createPolygonFromCoordinates: (
          coords: Array<{ lat: number; lng: number }>,
          name?: string
        ) => {
          if (!map || coords.length < 3) return;

          const polygon = new google.maps.Polygon({
            paths: coords.map((c) => ({ lat: c.lat, lng: c.lng })),
            strokeColor: "#FF0000",
            strokeOpacity: 0.8,
            strokeWeight: 2,
            fillColor: "#FF0000",
            fillOpacity: 0.35,
            map: map,
            clickable: true,
            editable: true,
          });

          // Calculate area and validate (max 1000 hectares)
          const areaInHectares = calculatePolygonArea(polygon);

          if (areaInHectares > 1000) {
            // Remove the polygon from map
            polygon.setMap(null);

            // Show error message
            window.alert(
              `Polygon area (${areaInHectares.toFixed(
                2
              )} ha) exceeds the maximum allowed size of 1000 hectares. Please enter coordinates for a smaller polygon.`
            );

            return;
          }

          // Use the existing onDrawingComplete callback to handle adding it to state
          const center = getPolygonCenter(polygon);
          const polygonCoords = getPolygonCoordinates(polygon);
          const id = `polygon-${++polygonIdCounter.current}`;
          const polygonData: PolygonData = {
            id,
            polygon,
            name: name || `Polygon ${polygonIdCounter.current}`,
            type: coords.length === 4 ? "rectangle" : "polygon",
            center,
            coordinates: polygonCoords,
          };

          polygon.setOptions({ clickable: true });

          google.maps.event.addListener(polygon, "click", () => {
            if (onPolygonClick) {
              onPolygonClick(polygonData);
            }
          });

          setPolygons((prev) => {
            if (prev.some((p) => p.id === id)) {
              return prev;
            }
            const updated = [...prev, polygonData];
            if (onPolygonsUpdate) {
              onPolygonsUpdate(updated);
            }
            return updated;
          });

          if (onPolygonComplete) {
            onPolygonComplete(polygonData);
          }

          // Fit map to polygon bounds
          const bounds = new google.maps.LatLngBounds();
          coords.forEach((coord) =>
            bounds.extend(new google.maps.LatLng(coord.lat, coord.lng))
          );
          map.fitBounds(bounds);
        },
      }),
      [
        polygons,
        onPolygonsUpdate,
        map,
        getPolygonCenter,
        getPolygonCoordinates,
        calculatePolygonArea,
        onPolygonComplete,
        onPolygonClick,
      ]
    );

    // Keep the latest completion handler without restarting a drawing in progress
    const onDrawingCompleteRef = useRef(onDrawingComplete);
    useEffect(() => {
      onDrawingCompleteRef.current = onDrawingComplete;
    }, [onDrawingComplete]);

    // Custom drawing: replaces the removed DrawingManager
    useEffect(() => {
      if (!map || !activeDrawMode) return;

      const mode = activeDrawMode;
      const listeners: google.maps.MapsEventListener[] = [];
      const points: google.maps.LatLng[] = [];
      let preview: google.maps.Polyline | google.maps.Rectangle | google.maps.Circle | null =
        null;

      // Let clicks on existing shapes reach the map while drawing
      const existing = polygonsRef.current;
      existing.forEach((p) => p.polygon.setOptions({ clickable: false }));
      map.setOptions({
        draggableCursor: "crosshair",
        disableDoubleClickZoom: true,
      });

      const finish = (polygon: google.maps.Polygon | null) => {
        cleanup();
        setActiveDrawMode(null);
        if (polygon) onDrawingCompleteRef.current(polygon, mode);
      };

      const makePolygon = (path: google.maps.LatLngLiteral[]) =>
        new google.maps.Polygon({
          ...SHAPE_STYLE,
          paths: path,
          map,
          clickable: true,
          editable: true,
          zIndex: 1,
        });

      const finishPolygon = () => {
        // A double-click also fires two clicks at the same spot: drop repeats
        const path = points.filter(
          (pt, i) => i === 0 || !pt.equals(points[i - 1])
        );
        if (path.length < 3) return;
        finish(makePolygon(path.map((pt) => pt.toJSON())));
      };

      listeners.push(
        map.addListener("click", (e: google.maps.MapMouseEvent) => {
          if (!e.latLng) return;
          const pt = e.latLng;

          if (mode === "polygon") {
            points.push(pt);
            if (!preview) {
              preview = new google.maps.Polyline({
                ...SHAPE_STYLE,
                map,
                clickable: false,
              });
            }
            (preview as google.maps.Polyline).setPath([...points, pt]);
            return;
          }

          if (points.length === 0) {
            points.push(pt);
            preview =
              mode === "rectangle"
                ? new google.maps.Rectangle({
                    ...SHAPE_STYLE,
                    map,
                    clickable: false,
                    bounds: new google.maps.LatLngBounds(pt, pt),
                  })
                : new google.maps.Circle({
                    ...SHAPE_STYLE,
                    map,
                    clickable: false,
                    center: pt,
                    radius: 0,
                  });
            return;
          }

          const start = points[0];
          if (mode === "rectangle") {
            const sw = {
              lat: Math.min(start.lat(), pt.lat()),
              lng: Math.min(start.lng(), pt.lng()),
            };
            const ne = {
              lat: Math.max(start.lat(), pt.lat()),
              lng: Math.max(start.lng(), pt.lng()),
            };
            if (sw.lat === ne.lat || sw.lng === ne.lng) return;
            finish(
              makePolygon([
                { lat: sw.lat, lng: sw.lng },
                { lat: ne.lat, lng: sw.lng },
                { lat: ne.lat, lng: ne.lng },
                { lat: sw.lat, lng: ne.lng },
              ])
            );
          } else {
            const radius = google.maps.geometry.spherical.computeDistanceBetween(
              start,
              pt
            );
            if (radius === 0) return;
            const circlePath: google.maps.LatLngLiteral[] = [];
            const numPoints = 64;
            for (let i = 0; i < numPoints; i++) {
              circlePath.push(
                google.maps.geometry.spherical
                  .computeOffset(start, radius, (i * 360) / numPoints)
                  .toJSON()
              );
            }
            finish(makePolygon(circlePath));
          }
        })
      );

      listeners.push(
        map.addListener("mousemove", (e: google.maps.MapMouseEvent) => {
          if (!e.latLng || !preview || points.length === 0) return;
          const pt = e.latLng;
          if (mode === "polygon") {
            (preview as google.maps.Polyline).setPath([...points, pt]);
          } else if (mode === "rectangle") {
            const start = points[0];
            (preview as google.maps.Rectangle).setBounds({
              south: Math.min(start.lat(), pt.lat()),
              west: Math.min(start.lng(), pt.lng()),
              north: Math.max(start.lat(), pt.lat()),
              east: Math.max(start.lng(), pt.lng()),
            });
          } else {
            (preview as google.maps.Circle).setRadius(
              google.maps.geometry.spherical.computeDistanceBetween(
                points[0],
                pt
              )
            );
          }
        })
      );

      if (mode === "polygon") {
        listeners.push(map.addListener("dblclick", finishPolygon));
      }

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") finish(null);
        else if (e.key === "Enter" && mode === "polygon") finishPolygon();
      };
      window.addEventListener("keydown", onKeyDown);

      let cleanedUp = false;
      function cleanup() {
        if (cleanedUp) return;
        cleanedUp = true;
        listeners.forEach((l) => l.remove());
        window.removeEventListener("keydown", onKeyDown);
        preview?.setMap(null);
        preview = null;
        existing.forEach((p) => p.polygon.setOptions({ clickable: true }));
        map!.setOptions({
          draggableCursor: null,
          disableDoubleClickZoom: false,
        });
      }

      return cleanup;
    }, [map, activeDrawMode]);

    // Geocode country and create rectangular polygon
    useEffect(() => {
      if (!map || !geocoderRef.current || !searchQuery) return;

      const searchCountry = async () => {
        try {
          const response = await geocoderRef.current!.geocode({
            address: searchQuery,
          });

          if (response.results.length > 0) {
            const result = response.results[0];
            const bounds = result.geometry.viewport || result.geometry.bounds;

            if (bounds) {
              const ne = bounds.getNorthEast();
              const sw = bounds.getSouthWest();

              // Create rectangular polygon
              const rectanglePath: google.maps.LatLngLiteral[] = [
                { lat: sw.lat(), lng: sw.lng() }, // Southwest
                { lat: ne.lat(), lng: sw.lng() }, // Northwest
                { lat: ne.lat(), lng: ne.lng() }, // Northeast
                { lat: sw.lat(), lng: ne.lng() }, // Southeast
              ];

              // Create new polygon (don't clear existing ones for country search)
              const newPolygon = new google.maps.Polygon({
                paths: rectanglePath,
                strokeColor: "#FF0000",
                strokeOpacity: 0.8,
                strokeWeight: 2,
                fillColor: "#FF0000",
                fillOpacity: 0.35,
                map: map,
              });

              // Calculate area and validate (max 1000 hectares)
              const areaInHectares = calculatePolygonArea(newPolygon);

              if (areaInHectares > 1000) {
                // Remove the polygon from map
                newPolygon.setMap(null);

                // Show error message
                window.alert(
                  `Selected area (${areaInHectares.toFixed(
                    2
                  )} ha) exceeds the maximum allowed size of 1000 hectares. Please select a smaller region or draw a custom polygon.`
                );

                return;
              }

              // Fit map to bounds
              map.fitBounds(bounds);

              const center = getPolygonCenter(newPolygon);
              const coordinates = getPolygonCoordinates(newPolygon);
              const id = `polygon-${++polygonIdCounter.current}`;
              const polygonData: PolygonData = {
                id,
                polygon: newPolygon,
                name: searchQuery,
                type: "country",
                center,
                coordinates,
              };

              // Make polygon clickable
              newPolygon.setOptions({ clickable: true });

              // Add click listener
              google.maps.event.addListener(newPolygon, "click", () => {
                if (onPolygonClick) {
                  onPolygonClick(polygonData);
                }
              });

              setPolygons((prev) => {
                // Check if polygon with this ID already exists to prevent duplicates
                if (prev.some((p) => p.id === id)) {
                  return prev;
                }
                const updated = [...prev, polygonData];
                if (onPolygonsUpdate) {
                  onPolygonsUpdate(updated);
                }
                return updated;
              });

              if (onPolygonComplete) {
                onPolygonComplete(polygonData);
              }
            }
          }
        } catch (error) {
          console.error("Geocoding error:", error);
        }
      };

      // Debounce search
      const timeoutId = setTimeout(searchCountry, 500);
      return () => clearTimeout(timeoutId);
    }, [
      searchQuery,
      map,
      onPolygonComplete,
      getPolygonCenter,
      getPolygonCoordinates,
      calculatePolygonArea,
      onPolygonClick,
      onPolygonsUpdate,
    ]);

    // Control drawing mode from parent
    useEffect(() => {
      if (drawingMode !== undefined) {
        setActiveDrawMode(drawingMode);
      }
    }, [drawingMode]);

    // Control map type from parent
    useEffect(() => {
      if (map) {
        map.setMapTypeId(mapTypeId);
      }
    }, [map, mapTypeId]);

    if (!isLoaded) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-slate-900">
          <div className="text-white">Loading map...</div>
        </div>
      );
    }

    return (
      <div className="relative w-full h-full">
        <GoogleMap
          mapContainerStyle={containerStyle}
          center={initialCenter}
          zoom={zoom}
          onLoad={onLoad}
          onUnmount={onUnmount}
          options={{
            disableDefaultUI: true,
            zoomControl: false,
            streetViewControl: false,
            mapTypeControl: false,
            fullscreenControl: false,
            mapTypeId: mapTypeId,
          }}
        />
        {activeDrawMode && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-10 rounded-md bg-slate-900/85 px-3 py-2 text-sm text-white shadow-lg">
            {DRAW_HINTS[activeDrawMode]}
          </div>
        )}
      </div>
    );
  }
);

GoogleMapComponent.displayName = "GoogleMapComponent";
