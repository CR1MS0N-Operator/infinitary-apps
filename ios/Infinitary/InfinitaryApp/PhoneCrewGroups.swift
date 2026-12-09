import InfinitaryKit

/// Grouping the crew animation by project (docs/crew-orbits.md, "Grouping by project"), while the computer's
/// Appearance groups it so: a port of the desktop's src/renderer/src/character/crew/crewGroups.ts (`groupPlanOf`,
/// `groupOf`), replayed against that rule's own readings in PhoneCrewGroupsTests.
///
/// While a branched fleet is open (more than one first mate named), either grouping seats each crew under its
/// owning first mate instead, as the desktop's `ComputerOrbits.setFleet` does: the lead's crew ring the first mate,
/// each branch mate's crew sit in that mate's named group, and an away computer's crew keep its frozen group.
///
/// - A crewmate whose computer is away (out of reach, or not known to be in reach) stays in that computer's frozen group.
/// - The built-in projects, Scratch and the app's own workspace, always sit with the first mate.
/// - So does the middle project: the only project of the person's own with crew, else the phone's project focus
///   (`PhoneProjectFocus`), else none.
/// - Every other crewmate sits in its project's group.
/// - A crewmate whose project the board does not name yet keeps its computer's group (the first mate's, while branched).
enum PhoneCrewGroups {
    static let home = "home"
    /// A project group's id is this, then the project's id: never a computer's id.
    static let prefix = "project:"
    /// A branch first mate's group id is this, then its seat: the desktop's `SEAT_GROUP`.
    static let seatPrefix = "seat:"
    /// The lead first mate's seat (`LEAD_FIRSTMATE`); the other seats are the branch mates'.
    static let leadSeat = "1"

    struct Project: Equatable {
        let id: String
        let name: String
        let builtIn: Bool
        /// The branch seat owning the project, or nil for the lead's (`firstmateSeat` on the wire).
        var seat: String? = nil
    }

    struct Crew: Equatable { let id: String; let computer: String; let away: Bool }
    struct Group: Equatable { let id: String; let name: String }
    struct Plan: Equatable {
        /// The project that orbits the first mate at full size, or none. Always none while branched.
        let middle: String?
        /// The groups that hold crew, in the board's order (a branched fleet's, in seat order).
        let groups: [Group]
        /// While branched, the groups are first mates' (`seatPrefix` ids), not projects'.
        var fleet: Bool = false
    }

    /// A branch seat: a valid seat that is not the lead's (`isFleetSeat` in src/shared/fleet.ts).
    static func branchSeat(_ seat: String?) -> String? {
        guard let seat, ["2", "3", "4"].contains(seat) else { return nil }
        return seat
    }

    /// The branch seats the board names, in seat order: the fleet's signature for the roster cache, as the
    /// desktop's fleet seats are (src/shared/fleet.ts `fleetSeatIdsOfProjects`, lead apart).
    static func branchSeats(of projects: [PhoneBoard.Project]) -> [String] {
        Array(Set(projects.compactMap { branchSeat($0.firstmateSeat) })).sorted()
    }

    /// The plan while a branched fleet is open, or nil while it is not: each branch mate with crew present sits
    /// under its own name (`nameOf`), the lead's crew ring the first mate. The desktop lists a seat group also
    /// while its last crewmate is leaving; the phone has no leaving state to read, so presence is the list.
    static func fleetPlan(projects: [Project], projectOf: (String) -> String?, crew: [Crew],
                          nameOf: (String) -> String) -> Plan? {
        let byID = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var held = Set<String>()
        for member in crew where !member.away {
            if let seat = byID[projectOf(member.id) ?? ""].flatMap({ branchSeat($0.seat) }) { held.insert(seat) }
        }
        let seated = Set(projects.compactMap { branchSeat($0.seat) })
        guard !seated.isEmpty else { return nil }
        return Plan(middle: nil, groups: held.sorted().map { Group(id: seatPrefix + $0, name: nameOf($0)) }, fleet: true)
    }

    /// Scratch (no repository) or the app's own workspace (a `personal` repository), as the desktop's `builtInProject`.
    static func builtIn(_ project: PhoneBoard.Project) -> Bool { project.repo == nil || project.repo?.kind == "personal" }

    /// The plan for this roster, or nil for grouping by computer: the switch is off, or the board names no projects.
    static func plan(grouping: String, projects: [Project], projectOf: (String) -> String?, focus: String?, crew: [Crew]) -> Plan? {
        guard grouping == "project", !projects.isEmpty else { return nil }
        let byID = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var own = Set<String>()
        for member in crew where !member.away {
            if let project = byID[projectOf(member.id) ?? ""], !project.builtIn { own.insert(project.id) }
        }
        let focused = focus.flatMap { byID[$0] }
        let middle = own.count == 1 ? own.first : focused.flatMap { $0.builtIn ? nil : $0.id }
        return Plan(middle: middle, groups: projects.filter { own.contains($0.id) && $0.id != middle }
            .map { Group(id: prefix + $0.id, name: $0.name) })
    }

    /// The group a crewmate sits in under `plan`; a project the board does not name keeps its computer,
    /// or joins the lead's ring while branched, as the desktop's fleet `groupOf` sends an unnamed seat home.
    static func group(_ plan: Plan, projects: [Project], projectOf: (String) -> String?, _ member: Crew) -> String {
        if member.away { return member.computer }
        guard let project = projects.first(where: { $0.id == projectOf(member.id) }) else {
            return plan.fleet ? home : member.computer
        }
        if plan.fleet {
            guard let seat = branchSeat(project.seat), plan.groups.contains(where: { $0.id == seatPrefix + seat })
            else { return home }
            return seatPrefix + seat
        }
        return project.builtIn || project.id == plan.middle ? home : prefix + project.id
    }

    /// Each active crewmate's group on this board, by task id, and the plan; nil groups everyone by computer.
    static func read(board: PhoneBoard?, tasks: [PhoneTask], presence: [PhoneComputerPresence], grouping: String,
                     focus: String? = nil)
        -> (plan: Plan, groups: [String: String])? {
        guard let board else { return nil }
        let projects = board.projects.map { Project(id: $0.id, name: $0.name, builtIn: builtIn($0), seat: branchSeat($0.firstmateSeat)) }
        let projectOf = Dictionary(tasks.map { ($0.id, $0.projectId) }, uniquingKeysWith: { first, _ in first })
        let crew = tasks.map { task -> Crew in
            let computer = PhoneSceneRoster.computerID(task)
            return Crew(id: task.id, computer: computer,
                        away: computer != home && presence.first { $0.id == computer }?.inReach != true)
        }
        // A branched fleet seats each mate's crew whatever the grouping switch says, as the desktop's does.
        let nameOf = { (seat: String) in seat == leadSeat ? PhoneMessages.crewmateFirstmate() : PhoneMessages.crewmateFirstmateSeat(seat: seat) }
        guard let plan = fleetPlan(projects: projects, projectOf: { projectOf[$0] }, crew: crew, nameOf: nameOf)
            ?? plan(grouping: grouping, projects: projects, projectOf: { projectOf[$0] }, focus: focus, crew: crew)
        else { return nil }
        return (plan, Dictionary(crew.map { ($0.id, group(plan, projects: projects, projectOf: { projectOf[$0] }, $0)) },
                                 uniquingKeysWith: { first, _ in first }))
    }
}
