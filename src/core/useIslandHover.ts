import { useCallback, useEffect, useRef, useState } from "react";
import { createHoverController, type HoverOptions } from "./hoverState";

/**
 * Whether the island is expanded, as driven by the pointer (the Rust hit-test
 * thread inside Tauri, DOM events in the browser), touch, clicks and shortcuts.
 */
export function useIslandHover(options: HoverOptions) {
	const [open, setOpen] = useState(false);
	const [pinned, setPinned] = useState(false);

	const controllerRef = useRef<ReturnType<typeof createHoverController> | null>(null);
	if (!controllerRef.current) {
		controllerRef.current = createHoverController(options, {
			onOpenState: setOpen,
			onPinnedState: setPinned,
		});
	}
	controllerRef.current.updateOptions(options);

	useEffect(() => () => controllerRef.current?.dispose(), []);

	const onPointer = useCallback((inside: boolean) => controllerRef.current?.onPointer(inside), []);
	const lockHover = useCallback((on: boolean) => controllerRef.current?.lockHover(on), []);
	const keepOpen = useCallback((on: boolean, reason?: string) => controllerRef.current?.keepOpen(on, reason), []);
	const expectResize = useCallback(() => controllerRef.current?.expectResize(), []);
	const expand = useCallback(() => controllerRef.current?.expand(), []);
	const collapse = useCallback(() => controllerRef.current?.collapse(), []);
	const onPressOutside = useCallback(() => controllerRef.current?.onPressOutside(), []);
	const setPin = useCallback((on: boolean) => controllerRef.current?.setPin(on), []);

	return { open, pinned, setPin, expand, collapse, onPointer, onPressOutside, keepOpen, lockHover, expectResize };
}
