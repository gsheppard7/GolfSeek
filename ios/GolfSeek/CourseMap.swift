import GolfSeekCore
import SwiftUI

/// Meters on the ground to points on screen. Rotation turns the hole so it plays up the phone.
struct MapCamera: Equatable {
    var center = Point(x: 0, z: 0)
    var scale = 1.0
    var rotation = 0.0

    /// Fits a shot between the top bar and the panel.
    init(from a: Point, to b: Point, in size: CGSize, putting: Bool = false) {
        let length = max(a.distance(to: b), 1)
        center = Point(x: (a.x + b.x) / 2, z: (a.z + b.z) / 2)
        scale = putting ? min(45, size.height * 0.72 / max(length, 8))
            : min(6, max(0.2, min(size.height * 0.78 / length, size.width / 60)))
        rotation = -.pi / 2 - atan2(b.z - a.z, b.x - a.x)
    }

    init() {}

    func screen(_ p: Point, _ anchor: CGPoint) -> CGPoint {
        let dx = (p.x - center.x) * scale, dy = (p.z - center.z) * scale
        return CGPoint(x: anchor.x + dx * cos(rotation) - dy * sin(rotation),
                       y: anchor.y + dx * sin(rotation) + dy * cos(rotation))
    }

    func ground(_ s: CGPoint, _ anchor: CGPoint) -> Point {
        let d = offset(CGSize(width: s.x - anchor.x, height: s.y - anchor.y))
        return Point(x: center.x + d.x, z: center.z + d.z)
    }

    func offset(_ d: CGSize) -> Point {
        Point(x: (d.width * cos(rotation) + d.height * sin(rotation)) / scale,
              z: (-d.width * sin(rotation) + d.height * cos(rotation)) / scale)
    }
}

struct CourseMap: View {
    @Environment(AppModel.self) private var model
    let insets: EdgeInsets
    var planning = false
    @Binding var camera: MapCamera
    @State private var dragStart: MapCamera?
    @State private var zoomStart: Double?

    var body: some View {
        GeometryReader { geo in
            let anchor = CGPoint(x: geo.size.width / 2,
                                 y: insets.top + (geo.size.height - insets.top - insets.bottom) / 2)
            TimelineView(.animation(paused: model.rollStarted == nil)) { time in
                MapCanvas(camera: camera, anchor: anchor, model: model, planning: planning, now: time.date)
            }
                .contentShape(Rectangle())
                .onTapGesture { if !planning, !model.finding { model.tapped(camera.ground($0, anchor)) } }
                .gesture(
                    DragGesture(minimumDistance: 8)
                        .onChanged { drag in
                            let start = dragStart ?? camera
                            dragStart = start
                            let d = start.offset(drag.translation)
                            camera.center = Point(x: start.center.x - d.x, z: start.center.z - d.z)
                        }
                        .onEnded { _ in dragStart = nil }
                        .simultaneously(with: MagnifyGesture()
                            .onChanged { pinch in
                                let start = zoomStart ?? camera.scale
                                zoomStart = start
                                camera.scale = min(60, max(0.2, start * pinch.magnification))
                            }
                            .onEnded { _ in zoomStart = nil })
                )
                .onChange(of: FitKey(model, geo.size, insets, planning), initial: true) { old, new in
                    let area = CGSize(width: geo.size.width, height: geo.size.height - insets.top - insets.bottom)
                    guard let a = new.from, let b = new.to, area.height > 50 else { return }
                    var next = MapCamera(from: a, to: b, in: area, putting: new.putting)
                    // Turn the short way round.
                    next.rotation = camera.rotation + remainder(next.rotation - camera.rotation, 2 * .pi)
                    withAnimation(old == new ? nil : .smooth(duration: 0.5)) { camera = next }
                }
        }
        .ignoresSafeArea()
        .accessibilityLabel("Map of hole \(model.hole). Tap to place your ball.")
    }

    private struct FitKey: Equatable {
        let from, to: Point?
        let size: CGSize
        let top, bottom: CGFloat
        let putting: Bool

        @MainActor init(_ m: AppModel, _ size: CGSize, _ insets: EdgeInsets, _ planning: Bool) {
            putting = !planning && m.lie == .green
            if !planning, m.finding, let search = m.search, let area = search.areas.first {
                // Close enough to walk the area, still facing the way the shot went.
                let c = area.center, d = max(search.from.distance(to: c), 1), reach = max(45, area.most.map { c.distance(to: $0) }.max() ?? 0)
                let ux = (c.x - search.from.x) / d * reach, uz = (c.z - search.from.z) / d * reach
                (from, to) = (Point(x: c.x - ux, z: c.z - uz), Point(x: c.x + ux, z: c.z + uz))
            } else if putting, let pin = m.pin {
                // Look from behind the ball, or along the approach until the ball is placed.
                if let ball = m.puttBall, ball.distance(to: pin) < 80 {
                    (from, to) = (ball, pin)
                } else {
                    let tee = m.holeInfo?.tee ?? Point(x: pin.x, z: pin.z + 100), d = max(tee.distance(to: pin), 1)
                    let ux = (pin.x - tee.x) / d * 15, uz = (pin.z - tee.z) / d * 15
                    (from, to) = (Point(x: pin.x - ux, z: pin.z - uz), Point(x: pin.x + ux, z: pin.z + uz))
                }
            } else {
                from = (planning ? nil : m.advice?.start) ?? m.holeInfo?.tee
                to = (planning ? nil : m.advice?.target) ?? m.pin
            }
            self.size = size
            top = insets.top
            bottom = insets.bottom
        }
    }
}

private struct MapCanvas: View, Animatable {
    var camera: MapCamera
    let anchor: CGPoint
    let model: AppModel
    let planning: Bool
    let now: Date

    var animatableData: AnimatablePair<AnimatablePair<Double, Double>, AnimatablePair<Double, Double>> {
        get { .init(.init(camera.center.x, camera.center.z), .init(camera.scale, camera.rotation)) }
        set {
            camera.center = Point(x: newValue.first.first, z: newValue.first.second)
            camera.scale = newValue.second.first
            camera.rotation = newValue.second.second
        }
    }

    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color(red: 0.07, green: 0.11, blue: 0.08)))
            guard let course = model.course, let texture = model.texture else { return }
            var ground = context
            ground.translateBy(x: anchor.x, y: anchor.y)
            ground.rotate(by: .radians(camera.rotation))
            ground.scaleBy(x: camera.scale, y: camera.scale)
            ground.translateBy(x: -camera.center.x, y: -camera.center.z)
            let m = course.info.spacing
            // The origin is the center of the northwest pixel.
            ground.draw(Image(uiImage: texture), in: CGRect(
                x: -m / 2, y: -m / 2, width: Double(course.info.width) * m, height: Double(course.info.height) * m))

            func at(_ p: Point) -> CGPoint { camera.screen(p, anchor) }
            if planning {
                drawPlans(context, at)
                return
            }
            if model.finding, let search = model.search {
                drawSearch(context, at, search)
                return
            }
            if model.lie == .green {
                drawGreen(context, ground, at)
                return
            }
            if let advice = model.advice {
                if let other = model.showingPlanB ? advice.planA : advice.planB {
                    line(context, at(advice.start), at(other.option.aimPoint), .white.opacity(0.45), width: 1.5)
                }
                if let option = model.browsing ?? model.plan?.option {
                    let color: Color = model.browsing != nil ? .white : model.showingPlanB ? .planB : .fairway
                    for finish in option.finishes {
                        dot(context, at(finish), 3.5, color.opacity(0.75))
                    }
                    line(context, at(advice.start), at(option.aimPoint), color, width: 3)
                    ring(context, at(option.aimPoint), 9, color)
                }
            }
            if let pin = model.pin { flag(context, at(pin)) }
            if let ball = model.advice?.start ?? model.holeInfo?.tee {
                dot(context, at(ball), 8, .black.opacity(0.5))
                dot(context, at(ball), 6, .white)
            }
        }
    }

    /// Every tee shot for both plans, and the better plan's most typical hole.
    private func drawPlans(_ context: GraphicsContext, _ at: (Point) -> CGPoint) {
        if let c = model.comparison, c.hole == model.hole {
            for (plan, color) in [(c.b, Color.planB), (c.a, .fairway)] {
                for shot in plan.trials.compactMap(\.shots.first) { dot(context, at(shot.rest), 3, color.opacity(0.7)) }
            }
            for shot in c.best.trials[c.best.typical].shots {
                line(context, at(shot.from), at(shot.rest), c.aIsBest ? .fairway : .planB, width: 2.5)
                dot(context, at(shot.rest), 4.5, .white)
            }
        }
        if let pin = model.pin { flag(context, at(pin)) }
        if let tee = model.holeInfo?.tee { dot(context, at(tee), 6, .white) }
    }

    private func drawSearch(_ context: GraphicsContext, _ at: (Point) -> CGPoint, _ search: SearchResult) {
        for area in search.areas {
            for (outline, strength) in [(area.most, 0.25), (area.half, 0.4)] {
                let shape = Path { $0.addLines(outline.map(at)); $0.closeSubpath() }
                context.fill(shape, with: .color(.planB.opacity(strength)))
                context.stroke(shape, with: .color(.planB), style: .init(lineWidth: 2, lineJoin: .round))
            }
            ring(context, at(area.center), 8, .white)
            guard search.areas.count > 1 else { continue }
            context.draw(Text("\(Int((area.share * 100).rounded()))%").font(.caption.bold()).foregroundStyle(.white),
                         at: CGPoint(x: at(area.center).x, y: at(area.center).y - 18))
        }
        if let pin = model.pin { flag(context, at(pin)) }
        dot(context, at(search.from), 6, .white)
    }

    /// Slope colors, 10 cm height lines, downhill arrows and the predicted roll.
    private func drawGreen(_ context: GraphicsContext, _ ground: GraphicsContext, _ at: (Point) -> CGPoint) {
        // One path per color, so neighbors blend without seams.
        for (low, high, color) in [(0.0, 0.015, Color.fairway), (0.015, 0.03, .planB), (0.03, .infinity, .hazard)] {
            ground.fill(Path { path in
                for cell in model.greenCells where cell.sample.grade >= low && cell.sample.grade < high {
                    let side = cell.size * 1.02
                    path.addRect(CGRect(x: cell.center.x - side / 2, y: cell.center.z - side / 2, width: side, height: side))
                }
            }, with: .color(color.opacity(0.28)))
        }
        for (a, b) in model.greenLines {
            context.stroke(Path { $0.move(to: at(a)); $0.addLine(to: at(b)) }, with: .color(.white.opacity(0.35)), lineWidth: 1)
        }
        let every = max(1, Int((30 / (camera.scale * (model.greenCells.first?.size ?? 1))).rounded(.up)))
        for cell in model.greenCells where cell.sample.grade > 0.004 {
            guard Int(cell.center.x / cell.size) % every == 0, Int(cell.center.z / cell.size) % every == 0 else { continue }
            let g = cell.sample, p = at(cell.center)
            let turn = atan2(-g.slopeZ, -g.slopeX) + camera.rotation, length = 5 + min(g.grade, 0.05) * 160
            var arrow = context
            arrow.translateBy(x: p.x, y: p.y)
            arrow.rotate(by: .radians(turn))
            arrow.stroke(Path {
                $0.move(to: CGPoint(x: -length, y: 0))
                $0.addLine(to: CGPoint(x: length, y: 0))
                $0.move(to: CGPoint(x: length - 4, y: -4))
                $0.addLine(to: CGPoint(x: length, y: 0))
                $0.addLine(to: CGPoint(x: length - 4, y: 4))
            }, with: .color(.white.opacity(0.75)), lineWidth: 1.5)
        }
        var ball = model.puttBall
        if let putt = model.putt {
            line(context, at(putt.ball), at(putt.aim), .white.opacity(0.8), width: 1.5)
            let path = Path { p in
                p.move(to: at(putt.ball))
                putt.path.forEach { p.addLine(to: at($0.point)) }
            }
            context.stroke(path, with: .color(.black.opacity(0.4)), style: .init(lineWidth: 6, lineCap: .round, lineJoin: .round))
            context.stroke(path, with: .color(.fairway), style: .init(lineWidth: 4, lineCap: .round, lineJoin: .round))
            ring(context, at(putt.aim), 7, .white)
            if let started = model.rollStarted, let last = putt.path.last {
                let t = now.timeIntervalSince(started)
                ball = (putt.path.first { $0.t >= t } ?? last).point
            }
        }
        if let pin = model.pin { flag(context, at(pin)) }
        if let ball {
            dot(context, at(ball), 8, .black.opacity(0.5))
            dot(context, at(ball), 6, .white)
        }
    }

    private func dot(_ c: GraphicsContext, _ p: CGPoint, _ r: CGFloat, _ color: Color) {
        c.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)), with: .color(color))
    }

    private func ring(_ c: GraphicsContext, _ p: CGPoint, _ r: CGFloat, _ color: Color) {
        c.stroke(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)), with: .color(color), lineWidth: 3)
    }

    private func line(_ c: GraphicsContext, _ a: CGPoint, _ b: CGPoint, _ color: Color, width: CGFloat) {
        let path = Path { $0.move(to: a); $0.addLine(to: b) }
        c.stroke(path, with: .color(.black.opacity(0.35)), style: .init(lineWidth: width + 2, lineCap: .round))
        c.stroke(path, with: .color(color), style: .init(lineWidth: width, lineCap: .round, dash: [8, 7]))
    }

    private func flag(_ c: GraphicsContext, _ p: CGPoint) {
        c.stroke(Path { $0.move(to: p); $0.addLine(to: CGPoint(x: p.x, y: p.y - 26)) }, with: .color(.white), lineWidth: 2)
        c.fill(Path {
            $0.move(to: CGPoint(x: p.x, y: p.y - 26))
            $0.addLine(to: CGPoint(x: p.x + 15, y: p.y - 20))
            $0.addLine(to: CGPoint(x: p.x, y: p.y - 14))
        }, with: .color(.red))
        dot(c, p, 2.5, .white)
    }
}
