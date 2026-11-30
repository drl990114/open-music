/** Per-player subscriptions. Listener ownership ends at dispose(). */
export class TypedEvents<Events extends object> {
  private listeners = new Map<
    keyof Events,
    Set<(event: Events[keyof Events]) => void>
  >();
  on<Key extends keyof Events>(
    type: Key,
    listener: (event: Events[Key]) => void,
  ): () => void {
    let listeners = this.listeners.get(type);
    if (!listeners) this.listeners.set(type, (listeners = new Set()));
    // The map key binds each listener to exactly one event payload type.
    const bound = listener as (event: Events[keyof Events]) => void;
    listeners.add(bound);
    return () => {
      listeners.delete(bound);
    };
  }
  emit<Key extends keyof Events>(type: Key, event: Events[Key]): void {
    for (const listener of [...(this.listeners.get(type) ?? [])])
      listener(event);
  }
  clear(): void {
    this.listeners.clear();
  }
}
