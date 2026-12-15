# 002 · Gentler send ↔ stop swap

**Severity:** LOW · **Category:** Physicality & origin

## Problem
`Piko/Views/ChatView.swift` ~L351 and ~L368: the send and stop buttons swap with `.transition(.scale(scale: 0.8).combined(with: .opacity))`. 0.8 is a visible "pop" for a control hit on every message.

## Target
`.transition(.scale(scale: 0.9).combined(with: .opacity))` for both, keep the existing `.animation(.spring(duration: 0.25, bounce: 0), value: busy)`.

## Verify
Send a message: the arrow fades into the stop square without a noticeable size jump; slow-mo (Debug → Slow Animations in a simulator is not available on macOS, so record the screen and step frame by frame).
