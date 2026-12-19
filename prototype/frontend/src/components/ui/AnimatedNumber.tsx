"use client";

import { AnimatePresence, motion } from "framer-motion";

export function AnimatedValue({
  value,
  className = "",
}: {
  value: string | number;
  className?: string;
}) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={String(value)}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={`inline-block tabular-nums ${className}`}
      >
        {value}
      </motion.span>
    </AnimatePresence>
  );
}
