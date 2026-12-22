import { useEffect, useRef } from 'react';
import { Map, Marker, NavigationControl, type StyleSpecification } from 'maplibre-gl';
import type { Point, Stop } from '@dispatch/contracts';
import roads from '../../../fixtures/curitiba-roads.geojson?url';
import 'maplibre-gl/dist/maplibre-gl.css';

const style: StyleSpecification = {
  version: 8,
  sources: {
    demo: { type: 'geojson', data: roads, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' },
  },
  layers: [
    { id: 'base', type: 'background', paint: { 'background-color': '#e1ede1' } },
    { id: 'road-border', type: 'line', source: 'demo', paint: { 'line-color': '#a9c1b0', 'line-width': 5 } },
    { id: 'roads', type: 'line', source: 'demo', paint: { 'line-color': '#f9faf2', 'line-width': 3 } },
  ],
};

export function RouteMap({ stops, onPoint, selected }: { stops: Stop[]; onPoint?: (point: Point) => void; selected?: Point }) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<Map | null>(null);
  useEffect(() => {
    if (!host.current) return;
    try {
      map.current = new Map({
        container: host.current, style: import.meta.env.VITE_MAP_STYLE_URL || style,
        center: [-49.274, -25.429], zoom: 13.6,
      });
      map.current.addControl(new NavigationControl({ showCompass: false }));
    } catch {
      host.current.textContent = 'Mapa indisponível neste navegador. Consulte a lista de paradas.';
    }
    return () => { map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance || !onPoint) return;
    const choose = ({ lngLat }: { lngLat: { lng: number; lat: number } }) => onPoint([lngLat.lng, lngLat.lat]);
    instance.on('click', choose);
    instance.getCanvas().style.cursor = 'crosshair';
    return () => { instance.off('click', choose); instance.getCanvas().style.cursor = ''; };
  }, [onPoint]);
  useEffect(() => {
    const instance = map.current;
    if (!instance || !selected) return;
    const marker = new Marker({ color: '#a44924' }).setLngLat(selected).addTo(instance);
    return () => { marker.remove(); };
  }, [selected]);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const markers = stops.map((stop, index) => {
      const pin = document.createElement('span');
      pin.className = 'map-pin';
      pin.textContent = String(index + 1);
      pin.title = stop.address;
      return new Marker({ element: pin }).setLngLat(stop.point).addTo(instance);
    });
    return () => markers.forEach(marker => marker.remove());
  }, [stops]);
  return <div className="map" ref={host} aria-label="Mapa de paradas" />;
}
