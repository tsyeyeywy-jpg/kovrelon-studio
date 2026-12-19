use eframe::egui::*;
pub const BG: Color32 = Color32::from_rgb(17, 20, 26);
pub const SIDE: Color32 = Color32::from_rgb(12, 15, 20);
pub const CARD: Color32 = Color32::from_rgb(25, 30, 38);
pub const UP: Color32 = Color32::from_rgb(34, 41, 52);
pub const LINE: Color32 = Color32::from_rgb(47, 55, 67);
pub const FG: Color32 = Color32::from_rgb(239, 243, 249);
pub const MUTED: Color32 = Color32::from_rgb(156, 168, 186);
pub const DIM: Color32 = Color32::from_rgb(122, 137, 157);
pub const MINT: Color32 = Color32::from_rgb(99, 228, 196);
pub const BLUE: Color32 = Color32::from_rgb(126, 180, 255);
pub const LILAC: Color32 = Color32::from_rgb(183, 153, 255);
pub const GOLD: Color32 = Color32::from_rgb(249, 191, 118);
fn family(s: &str) -> FontFamily {
    FontFamily::Name(s.into())
}
pub fn setup(ctx: &Context) {
    ctx.set_theme(Theme::Dark);
    let mut f = FontDefinitions::default();
    for (name, file) in [
        ("body", "segoeui"),
        ("bold", "seguisb"),
        ("icon", "segmdl2"),
    ] {
        let font = if let Ok(data) = std::fs::read(format!(r"C:\Windows\Fonts\{file}.ttf")) {
            f.font_data
                .insert(name.into(), FontData::from_owned(data).into());
            name.to_string()
        } else {
            f.families[&FontFamily::Proportional][0].clone()
        };
        let mut stack = f.families[&FontFamily::Proportional].clone();
        stack.insert(0, font);
        f.families.insert(
            if name == "body" {
                FontFamily::Proportional
            } else {
                family(name)
            },
            stack,
        );
    }
    ctx.set_fonts(f);
    let mut v = Visuals::dark();
    v.panel_fill = BG;
    v.window_fill = CARD;
    v.extreme_bg_color = SIDE;
    v.selection.bg_fill = Color32::from_rgb(33, 96, 90);
    v.selection.stroke.color = MINT;
    v.hyperlink_color = MINT;
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, LINE);
    v.widgets.noninteractive.fg_stroke.color = FG;
    v.widgets.inactive.bg_fill = UP;
    v.widgets.inactive.weak_bg_fill = UP;
    v.widgets.inactive.fg_stroke.color = FG;
    v.widgets.inactive.bg_stroke = Stroke::new(1.0_f32, LINE);
    v.widgets.hovered.bg_fill = LINE;
    v.widgets.hovered.weak_bg_fill = LINE;
    v.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, DIM);
    for w in [
        &mut v.widgets.inactive,
        &mut v.widgets.hovered,
        &mut v.widgets.active,
    ] {
        w.corner_radius = CornerRadius::same(8)
    }
    ctx.set_visuals(v);
    ctx.style_mut(|s| {
        s.spacing.item_spacing = vec2(8., 8.);
        s.spacing.button_padding = vec2(12., 6.);
        s.spacing.interact_size.y = 32.;
        s.text_styles
            .insert(TextStyle::Body, FontId::proportional(15.));
        s.text_styles
            .insert(TextStyle::Button, FontId::proportional(14.));
        s.text_styles
            .insert(TextStyle::Monospace, FontId::monospace(14.));
    });
}
pub fn bold(text: impl Into<String>, size: f32) -> RichText {
    RichText::new(text)
        .font(FontId::new(size, family("bold")))
        .color(FG)
}
pub fn sub(ui: &mut Ui, text: impl Into<String>) {
    ui.label(RichText::new(text).size(14.).color(MUTED));
}
pub fn cap(ui: &mut Ui, text: &str) {
    ui.label(bold(text, 12.).color(DIM));
}
pub fn card() -> Frame {
    Frame::new()
        .fill(CARD)
        .inner_margin(18)
        .stroke(Stroke::new(1.0_f32, LINE))
        .corner_radius(15)
}
pub fn primary(ui: &mut Ui, text: &str) -> Response {
    ui.add(
        Button::new(bold(text, 14.).color(SIDE))
            .fill(MINT)
            .stroke(Stroke::NONE)
            .min_size(vec2(0., 35.)),
    )
}
pub fn glyph(p: &Painter, at: Pos2, icon: char, size: f32, c: Color32) {
    p.text(
        at,
        Align2::CENTER_CENTER,
        icon,
        FontId::new(size, family("icon")),
        c,
    );
}
pub fn icon(ui: &mut Ui, ch: char, tip: &str) -> bool {
    let (r, response) = ui.allocate_exact_size(vec2(32., 32.), Sense::click());
    if response.hovered() {
        ui.painter().rect_filled(r, 8, UP);
    }
    glyph(
        ui.painter(),
        r.center(),
        ch,
        16.,
        if response.hovered() { FG } else { MUTED },
    );
    response
        .on_hover_text(tip)
        .on_hover_cursor(CursorIcon::PointingHand)
        .clicked()
}
pub fn nav(ui: &mut Ui, ch: char, text: &str, active: bool) -> bool {
    let (r, response) = ui.allocate_exact_size(vec2(ui.available_width(), 39.), Sense::click());
    let p = ui.painter();
    if active || response.hovered() {
        p.rect_filled(
            r,
            9,
            if active {
                Color32::from_rgb(28, 52, 52)
            } else {
                CARD
            },
        );
    }
    let c = if active {
        MINT
    } else if response.hovered() {
        FG
    } else {
        MUTED
    };
    glyph(p, pos2(r.left() + 21., r.center().y), ch, 16., c);
    p.text(
        pos2(r.left() + 43., r.center().y),
        Align2::LEFT_CENTER,
        text,
        FontId::new(
            15.,
            if active {
                family("bold")
            } else {
                FontFamily::Proportional
            },
        ),
        c,
    );
    response.on_hover_cursor(CursorIcon::PointingHand).clicked()
}
pub fn tile(ui: &mut Ui, w: f32, ch: char, title: &str, desc: &str, c: Color32) -> bool {
    let (r, response) = ui.allocate_exact_size(vec2(w, 126.), Sense::click());
    let p = ui.painter();
    p.rect(
        r,
        14,
        if response.hovered() { UP } else { CARD },
        Stroke::new(1.0_f32, if response.hovered() { c } else { LINE }),
        StrokeKind::Inside,
    );
    let at = r.min + vec2(32., 31.);
    p.rect_filled(
        Rect::from_center_size(at, vec2(34., 34.)),
        10,
        c.gamma_multiply(0.13),
    );
    glyph(p, at, ch, 17., c);
    glyph(
        p,
        r.right_top() + vec2(-24., 25.),
        '\u{e8a7}',
        12.,
        if response.hovered() { c } else { DIM },
    );
    p.text(
        r.min + vec2(16., 59.),
        Align2::LEFT_TOP,
        title,
        FontId::new(16., family("bold")),
        FG,
    );
    p.text(
        r.min + vec2(16., 86.),
        Align2::LEFT_TOP,
        desc,
        FontId::proportional(13.5),
        MUTED,
    );
    response.on_hover_cursor(CursorIcon::PointingHand).clicked()
}
pub fn brand(ui: &mut Ui) {
    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 46.), Sense::hover());
    let p = ui.painter();
    let a = r.left_center() + vec2(6., -16.);
    p.rect_filled(Rect::from_min_size(a, vec2(32., 32.)), 10, MINT);
    for (x, y, u, v) in [(9., 8., 9., 24.), (10., 18., 21., 8.), (15., 14., 23., 24.)] {
        p.line_segment([a + vec2(x, y), a + vec2(u, v)], Stroke::new(3.4_f32, SIDE));
    }
    p.text(
        a + vec2(43., 15.),
        Align2::LEFT_CENTER,
        "Kovrelon",
        FontId::new(20., family("bold")),
        FG,
    );
    p.text(
        a + vec2(129., 16.),
        Align2::LEFT_CENTER,
        "Studio",
        FontId::proportional(19.),
        MUTED,
    );
}
pub fn hero(ui: &mut Ui) {
    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 139.), Sense::hover());
    let p = ui.painter_at(r);
    let w = r.width().min(850.);
    // A ribbon of sine curves in the empty part of the header.
    for j in 0..34 {
        let f = j as f32 / 33.;
        let tint = Color32::from_rgb(
            (91. + f * 50.) as u8,
            (231. - f * 113.) as u8,
            (199. + f * 55.) as u8,
        );
        let mut points = vec![];
        for i in 0..=140 {
            let t = i as f32 / 140.;
            let k = (std::f32::consts::PI * t).sin();
            let y = 68.
                + k * ((t * 8.4 - f * 3.9).sin() * 42.
                    + (f - 0.5) * 32.
                    + (t * 14. + f * 2.).cos() * 10.);
            points.push(pos2(r.right() - (1. - t) * w * 0.49, r.top() + y));
        }
        p.add(Shape::line(
            points,
            Stroke::new(1.05_f32, tint.gamma_multiply(0.61)),
        ));
    }
    p.text(
        r.left_top() + vec2(1., 19.),
        Align2::LEFT_TOP,
        "ЛОКАЛЬНЫЙ  АССИСТЕНТ",
        FontId::new(12., family("bold")),
        MINT,
    );
    p.text(
        r.left_top() + vec2(0., 40.),
        Align2::LEFT_TOP,
        "С чего начнём?",
        FontId::new(if w > 650. { 37. } else { 30. }, family("bold")),
        FG,
    );
    p.text(
        r.left_top() + vec2(1., 96.),
        Align2::LEFT_TOP,
        "Задайте вопрос или выберите инструмент",
        FontId::proportional(if w > 650. { 15. } else { 13. }),
        MUTED,
    );
}
pub fn intro(ui: &mut Ui, title: &str, subtitle: &str) {
    ui.add_space(12.);
    ui.label(bold(title, 29.));
    sub(ui, subtitle);
    ui.add_space(10.);
}

pub fn mark(ui: &Ui, r: Rect, xy: [f32; 2]) {
    let pos = r.min + vec2(xy[0] * r.width(), xy[1] * r.height());
    let p = ui.painter();
    p.circle_stroke(pos, 10., Stroke::new(4.0_f32, SIDE));
    p.circle_stroke(pos, 10., Stroke::new(2.0_f32, MINT));
    p.circle_filled(pos, 2.5, MINT);
}
