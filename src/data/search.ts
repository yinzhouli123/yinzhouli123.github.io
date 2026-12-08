export function normalizeSearch(value: string): string {
  return value.toLowerCase().replaceAll('ros 2', 'ros2');
}
