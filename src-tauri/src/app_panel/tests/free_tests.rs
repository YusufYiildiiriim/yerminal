use super::*;

pub(crate) const DOCK: PhysicalRect = PhysicalRect {
    x: 1000,
    y: 100,
    width: 400,
    height: 700,
};
pub(crate) const FREE: PhysicalRect = PhysicalRect {
    x: 20,
    y: 30,
    width: 300,
    height: 400,
};

pub(crate) fn free_wanted(screen: PhysicalRect, rel: PhysicalRect, live: Option<Live>) -> Wanted {
    Wanted {
        free: Some(rel),
        live,
        ..wanted(Some(7), true, false, Some(screen))
    }
}

pub(crate) fn free_settled(screen: PhysicalRect, outer: PhysicalRect) -> Applied {
    Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        placed: Some(placed(outer, free_clip(outer, screen))),
        ..Applied::default()
    }
}

pub(crate) fn live_free(outer: PhysicalRect, screen: PhysicalRect) -> Live {
    Live {
        outer,
        clip: Some(free_clip(outer, screen)),
        zoomed: false,
    }
}

#[test]
pub(crate) fn a_free_rectangle_inside_the_dock_is_kept_as_it_is() {
    assert_eq!(clamp_free(FREE, 400, 700), FREE);
    assert_eq!(
        clamp_free(rect(0, 0, 400, 700), 400, 700),
        rect(0, 0, 400, 700)
    );
}

#[test]
pub(crate) fn a_free_rectangle_dragged_out_is_pushed_back_inside_the_dock() {
    assert_eq!(
        clamp_free(rect(300, 30, 300, 400), 400, 700),
        rect(100, 30, 300, 400)
    );
    assert_eq!(
        clamp_free(rect(-50, -9, 300, 400), 400, 700),
        rect(0, 0, 300, 400)
    );
    assert_eq!(
        clamp_free(rect(20, 650, 300, 400), 400, 700),
        rect(20, 300, 300, 400)
    );
}

#[test]
pub(crate) fn a_free_rectangle_larger_than_the_dock_shrinks_to_it() {
    assert_eq!(
        clamp_free(rect(20, 30, 500, 900), 400, 700),
        rect(0, 0, 400, 700)
    );
    assert_eq!(
        clamp_free(rect(20, 30, 300, 400), 250, 700),
        rect(0, 30, 250, 400)
    );
}

#[test]
pub(crate) fn the_free_clip_is_the_window_rectangle_inside_the_dock_box() {
    // Inside: the whole window shows.
    assert_eq!(
        free_clip(rect(1020, 130, 300, 400), DOCK),
        rect(0, 0, 300, 400)
    );
    // Partly out to the left and the top: only the part over the dock box shows.
    assert_eq!(
        free_clip(rect(950, 80, 300, 400), DOCK),
        rect(50, 20, 250, 380)
    );
    // Partly out to the right and the bottom.
    assert_eq!(
        free_clip(rect(1300, 600, 300, 400), DOCK),
        rect(0, 0, 100, 200)
    );
    // Entirely outside: nothing shows.
    let none = free_clip(rect(0, 0, 100, 100), DOCK);
    assert_eq!((none.width, none.height), (0, 0));
}

#[test]
pub(crate) fn switching_to_free_keeps_the_current_rectangle_clamped_to_the_dock() {
    // A locked window overshoots the dock by its invisible frame and caption band.
    assert_eq!(
        start_free_rect(Some(rect(992, 69, 416, 738)), DOCK),
        rect(0, 0, 400, 700)
    );
    // A window already inside the dock keeps its place and size.
    assert_eq!(start_free_rect(Some(rect(1020, 130, 300, 400)), DOCK), FREE);
    // Nothing placed yet: the whole dock box.
    assert_eq!(start_free_rect(None, DOCK), rect(0, 0, 400, 700));
}

#[test]
pub(crate) fn a_free_window_is_placed_at_its_own_rectangle_on_the_first_tick() {
    let plan = plan_follow(&Applied::default(), &free_wanted(DOCK, FREE, None));
    assert_eq!(plan.place, Some(DOCK));
    assert_eq!(plan.free, Some(rect(1020, 130, 300, 400)));
    assert!(plan.show && plan.hide_others);
    assert!(!plan.fit);
    assert_eq!(plan.remember, None);
}

#[test]
pub(crate) fn a_free_window_keeps_its_offset_when_yerminal_moves() {
    let outer = rect(1020, 130, 300, 400);
    let moved = rect(1050, 110, 400, 700);
    let plan = plan_follow(
        &free_settled(DOCK, outer),
        &free_wanted(moved, FREE, Some(live_free(outer, DOCK))),
    );
    assert_eq!(plan.place, Some(moved));
    assert_eq!(plan.free, Some(rect(1070, 140, 300, 400)));
    assert_eq!(
        plan.remember, None,
        "the rectangle the user chose does not change"
    );
    assert!(!plan.show);
}

#[test]
pub(crate) fn a_shrinking_dock_clamps_the_free_window_without_forgetting_its_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let narrow = rect(1150, 100, 250, 700);
    let plan = plan_follow(
        &free_settled(DOCK, outer),
        &free_wanted(narrow, FREE, Some(live_free(outer, DOCK))),
    );
    assert_eq!(plan.free, Some(rect(1150, 130, 250, 400)));
    assert_eq!(plan.remember, None);
}

#[test]
pub(crate) fn a_settled_free_window_costs_nothing() {
    let outer = rect(1020, 130, 300, 400);
    let plan = plan_follow(
        &free_settled(DOCK, outer),
        &free_wanted(DOCK, FREE, Some(live_free(outer, DOCK))),
    );
    assert_eq!(plan, Plan::default());
}

#[test]
pub(crate) fn a_free_window_resized_by_the_user_is_not_snapped_back_and_its_new_size_is_remembered()
{
    let outer = rect(1020, 130, 300, 400);
    let wider = rect(1020, 130, 350, 420);
    let ended = Wanted {
        drag_ended: true,
        ..free_wanted(DOCK, FREE, Some(live_free(wider, DOCK)))
    };
    let plan = plan_follow(&free_settled(DOCK, outer), &ended);
    assert_eq!(
        plan.free,
        Some(wider),
        "placed where the user left it (the clip follows)"
    );
    assert_eq!(plan.remember, Some(rect(20, 30, 350, 420)));
    assert!(!plan.fit && !plan.clip_only);
}

#[test]
pub(crate) fn a_free_window_dragged_out_of_the_dock_is_put_back_inside_once_the_drag_ends() {
    let outer = rect(1020, 130, 300, 400);
    let out = rect(1300, 130, 300, 400);
    let ended = Wanted {
        drag_ended: true,
        ..free_wanted(DOCK, FREE, Some(live_free(out, DOCK)))
    };
    let plan = plan_follow(&free_settled(DOCK, outer), &ended);
    assert_eq!(plan.free, Some(rect(1100, 130, 300, 400)));
    assert_eq!(plan.remember, Some(rect(100, 30, 300, 400)));
}
