import GolfSeekCore
import SceneKit
import SwiftUI

/// One or more planned swings over the real terrain. Heights are not exaggerated.
struct ReplayView: View {
    @Environment(\.dismiss) private var dismiss
    let course: CoursePack
    let texture: UIImage
    let replay: Replay
    @State private var stage: ReplayScene?

    var body: some View {
        ZStack(alignment: .top) {
            SceneView(scene: stage?.scene, pointOfView: stage?.camera, options: .allowsCameraControl)
                .ignoresSafeArea()
            HStack {
                VStack(alignment: .leading) {
                    Text(replay.title).font(.headline)
                    Text(replay.subtitle).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }
                    .accessibilityLabel("Close")
            }
            .padding(.leading, 16).padding(.trailing, 6).padding(.vertical, 6)
            .background(.ultraThinMaterial, in: .rect(cornerRadius: 18))
            .padding(.horizontal, 12)
        }
        .safeAreaInset(edge: .bottom) {
            HStack(spacing: 10) {
                Button { stage?.standBehindBall() } label: {
                    Label("Your view", systemImage: "eye").frame(maxWidth: .infinity, minHeight: 36)
                }
                .buttonStyle(.bordered).tint(.white)
                Button { stage?.play() } label: {
                    Label("Replay", systemImage: "play.fill").frame(maxWidth: .infinity, minHeight: 36)
                }
                .buttonStyle(.borderedProminent).foregroundStyle(.black)
            }
            .padding(.horizontal, 16)
        }
        .onAppear {
            guard stage == nil else { return }
            stage = ReplayScene(course: course, texture: texture, replay: replay)
            stage?.play()
        }
    }
}

@MainActor
private final class ReplayScene {
    let scene = SCNScene()
    let camera = SCNNode()
    private let ball = SCNNode(geometry: SCNSphere(radius: 0.9))
    private let trail = SCNNode()
    private let legs: [[PathPoint]]
    private let start, aim: SCNVector3

    init(course: CoursePack, texture: UIImage, replay: Replay) {
        legs = replay.legs.filter { ($0.last?.t ?? 0) > 0 }
        func place(_ p: Point, up: Double = 0) -> SCNVector3 {
            SCNVector3(p.x, (course.terrain.groundHeight(p.x, p.z) ?? 0) + up, p.z)
        }
        start = place(replay.start)
        aim = place(replay.aim)

        scene.background.contents = UIColor(red: 0.55, green: 0.74, blue: 0.9, alpha: 1)
        scene.fogColor = UIColor(red: 0.62, green: 0.77, blue: 0.88, alpha: 1)
        scene.fogStartDistance = 500
        scene.fogEndDistance = 1400
        scene.rootNode.addChildNode(SCNNode(geometry: Self.ground(course, texture, around: [replay.start, replay.target])))

        let pole = SCNNode(geometry: SCNCylinder(radius: 0.12, height: 5))
        pole.geometry?.firstMaterial = Self.flat(.white)
        pole.position = place(replay.target, up: 2.5)
        let cloth = SCNNode(geometry: SCNPlane(width: 2.4, height: 1.5))
        cloth.geometry?.firstMaterial = Self.flat(.systemRed)
        cloth.position = SCNVector3(1.2, 1.7, 0)
        cloth.constraints = [SCNBillboardConstraint()]
        pole.addChildNode(cloth)
        scene.rootNode.addChildNode(pole)

        for path in legs {
            for (a, b) in zip(path, path.dropFirst()) { addSegment(a.position, b.position, from: path[0].position) }
        }
        scene.rootNode.addChildNode(trail)
        let marker = SCNNode(geometry: SCNTorus(ringRadius: 4, pipeRadius: 0.35))
        marker.geometry?.firstMaterial = Self.flat(UIColor(red: 0.45, green: 0.95, blue: 0.47, alpha: 1))
        marker.position = place(replay.aim, up: 0.5)
        scene.rootNode.addChildNode(marker)
        ball.geometry?.firstMaterial = Self.flat(.white)
        ball.position = start
        scene.rootNode.addChildNode(ball)

        camera.camera = SCNCamera()
        camera.camera?.zFar = 3000
        camera.camera?.zNear = 0.3
        camera.camera?.fieldOfView = 55
        scene.rootNode.addChildNode(camera)
        lookFrom(start, toward: aim, back: 38, up: 20)
    }

    /// Runs the ball along each modeled path in turn at its real speed, up to eight seconds a swing.
    func play() {
        ball.removeAllActions()
        trail.isHidden = false
        ball.scale = SCNVector3(1, 1, 1)
        fly(0)
    }

    private func fly(_ leg: Int) {
        guard legs.indices.contains(leg), let first = legs[leg].first, let last = legs[leg].last else { return }
        let path = legs[leg], rate = max(1, last.t / 8)
        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0.6
        let from = SCNVector3(first.position.x, first.position.y, first.position.z)
        lookFrom(from, toward: leg == 0 ? aim : SCNVector3(last.position.x, last.position.y, last.position.z), back: 38, up: 20)
        SCNTransaction.commit()
        let flight = SCNAction.customAction(duration: last.t / rate) { node, elapsed in
            let t = Double(elapsed) * rate
            let i = min(max(path.firstIndex { $0.t >= t } ?? path.count - 1, 1), path.count - 1)
            let a = path[i - 1], b = path[i]
            let f = b.t > a.t ? min(1, max(0, (t - a.t) / (b.t - a.t))) : 1
            node.position = SCNVector3(a.position.x + (b.position.x - a.position.x) * f,
                                       a.position.y + (b.position.y - a.position.y) * f + 0.5,
                                       a.position.z + (b.position.z - a.position.z) * f)
        }
        let next = SCNAction.run { [weak self] _ in Task { @MainActor in self?.fly(leg + 1) } }
        ball.runAction(leg + 1 < legs.count ? .sequence([flight, .wait(duration: 0.8), next]) : flight)
    }

    /// Eye height behind the ball. The trail is hidden so it can't block the target.
    func standBehindBall() {
        ball.removeAllActions()
        ball.position = start
        trail.isHidden = true
        // Close to real size. The replay ball is enlarged so it shows from a distance.
        ball.scale = SCNVector3(0.06, 0.06, 0.06)
        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0.8
        lookFrom(start, toward: aim, back: 7, up: 1.9)
        SCNTransaction.commit()
    }

    private func lookFrom(_ start: SCNVector3, toward aim: SCNVector3, back: Float, up: Float) {
        let dx = aim.x - start.x, dz = aim.z - start.z, length = max(hypot(dx, dz), 1)
        camera.position = SCNVector3(start.x - dx / length * back, start.y + up, start.z - dz / length * back)
        camera.look(at: SCNVector3(aim.x, aim.y + 4, aim.z))
    }

    private func addSegment(_ a: Vec3, _ b: Vec3, from tee: Vec3) {
        let from = SCNVector3(a.x, a.y + 0.4, a.z), to = SCNVector3(b.x, b.y + 0.4, b.z)
        let d = SCNVector3(to.x - from.x, to.y - from.y, to.z - from.z)
        let length = sqrt(d.x * d.x + d.y * d.y + d.z * d.z)
        guard length > 0.05 else { return }
        // Wider with distance, so it looks even from behind the ball.
        let width = 0.05 + 0.002 * hypot(to.x - Float(tee.x), to.z - Float(tee.z))
        let node = SCNNode(geometry: SCNCylinder(radius: CGFloat(width), height: CGFloat(length)))
        (node.geometry as? SCNCylinder)?.radialSegmentCount = 6
        node.geometry?.firstMaterial = Self.flat(UIColor(red: 0.45, green: 0.95, blue: 0.47, alpha: 1))
        node.position = SCNVector3((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2)
        node.look(at: to, up: SCNVector3(0, 1, 0), localFront: SCNVector3(0, 1, 0))
        trail.addChildNode(node)
    }

    private static func flat(_ color: UIColor) -> SCNMaterial {
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.diffuse.contents = color
        material.isDoubleSided = true
        return material
    }

    /// A 3 m render mesh around the shot. The physics uses the full 1 m grid.
    private static func ground(_ course: CoursePack, _ texture: UIImage, around points: [Point]) -> SCNGeometry {
        let info = course.info, step = 3.0, margin = 260.0
        let maxX = Double(info.width - 1) * info.spacing, maxZ = Double(info.height - 1) * info.spacing
        let x0 = max(0, points.map(\.x).min()! - margin), x1 = min(maxX, points.map(\.x).max()! + margin)
        let z0 = max(0, points.map(\.z).min()! - margin), z1 = min(maxZ, points.map(\.z).max()! + margin)
        let columns = Int((x1 - x0) / step) + 1, rows = Int((z1 - z0) / step) + 1
        var vertices: [SCNVector3] = [], uvs: [CGPoint] = [], known: [Bool] = []
        for r in 0..<rows {
            for c in 0..<columns {
                let x = x0 + Double(c) * step, z = z0 + Double(r) * step
                let height = course.terrain.groundHeight(x, z)
                known.append(height != nil)
                vertices.append(SCNVector3(x, height ?? 0, z))
                uvs.append(CGPoint(x: (x / info.spacing + 0.5) / Double(info.width),
                                   y: (z / info.spacing + 0.5) / Double(info.height)))
            }
        }
        var indices: [UInt32] = []
        for r in 0..<(rows - 1) {
            for c in 0..<(columns - 1) {
                let a = r * columns + c, b = a + 1, d = a + columns, e = d + 1
                // Leave a hole where the survey has no data.
                guard known[a], known[b], known[d], known[e] else { continue }
                indices += [a, d, b, b, d, e].map(UInt32.init)
            }
        }
        let geometry = SCNGeometry(
            sources: [SCNGeometrySource(vertices: vertices), SCNGeometrySource(textureCoordinates: uvs)],
            elements: [SCNGeometryElement(indices: indices, primitiveType: .triangles)]
        )
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.diffuse.contents = texture
        material.diffuse.mipFilter = .linear
        material.diffuse.maxAnisotropy = 8
        material.isDoubleSided = true
        geometry.firstMaterial = material
        return geometry
    }
}
