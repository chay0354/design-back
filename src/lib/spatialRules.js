// Single source: SPATIAL_RULESET.json, handoff 30.12.2026. Design heuristics, not safety standards.
export const SPATIAL_RULESET = {
  "schema_version": 1,
  "revision": "ELLA-2026-12-30-INTEGRATED",
  "units": "cm",
  "status": "implementation_template; explicit source and release verification required",
  "data_policy": {
    "dimensions": "true exterior dimensions override all estimates",
    "fit_claim": false,
    "clearances": "design heuristics only; no maximum; not safety standards; apply only to actual passage/operation",
    "hard_safety_overrides": true,
    "approx_visual_only_allowed_if_explicit_and_safe": true,
    "measure_from_single_photo": false,
    "new_questionnaire_fields": false,
    "design_child": "existing questionnaire explicit selected child",
    "additional_children": "sleeping composition, age, safety, space; no automatic additional furniture",
    "furniture": "existing retained and approved package recommendations; only generic bed/wardrobe where explicitly requested",
    "render_provider": "Gemini"
  },
  "bed_defaults": [
    {
      "type": "crib",
      "width_cm": 70,
      "length_cm": 130,
      "height_cm": null,
      "note": "approximate; age and manufacturer suitability",
      "source": "studio_approximate"
    },
    {
      "type": "transition",
      "width_cm": 80,
      "length_cm": 170,
      "height_cm": null,
      "note": "approximate",
      "source": "studio_approximate"
    },
    {
      "type": "montessori",
      "width_cm": 90,
      "length_cm": 200,
      "height_cm": null,
      "note": "low floor bed; vary by age; not infant sleep assumption",
      "source": "studio_approximate"
    },
    {
      "type": "single",
      "width_cm": 90,
      "length_cm": 200,
      "height_cm": null,
      "note": "alternate length 210",
      "source": "studio_approximate"
    },
    {
      "type": "wide_single",
      "width_cm": 130,
      "length_cm": 210,
      "height_cm": null,
      "note": "approximate",
      "source": "studio_approximate"
    },
    {
      "type": "double",
      "width_cm": 160,
      "length_cm": 200,
      "height_cm": null,
      "note": "studio illustrative default",
      "source": "studio_approximate"
    },
    {
      "type": "bunk",
      "width_cm": 100,
      "length_cm": 210,
      "height_cm": 160,
      "note": "verify ceiling, ladder and actual model; upper bunk not under 6",
      "source": "studio_approximate"
    },
    {
      "type": "trundle",
      "width_cm": 90,
      "length_cm": 210,
      "height_cm": null,
      "note": "closed; open footprint must be supplied or estimated only; verify",
      "source": "studio_approximate"
    },
    {
      "type": "loft",
      "width_cm": 100,
      "length_cm": 210,
      "height_cm": null,
      "note": "low height 110–140; high 170–200; no high-bed sleep under 6",
      "source": "studio_approximate"
    }
  ],
  "furniture_ranges": [
    {
      "type": "changing_table",
      "width_cm": [
        80,
        120
      ],
      "depth_cm": [
        50,
        80
      ],
      "height_cm": [
        85,
        105
      ],
      "source": "studio_approximate"
    },
    {
      "type": "dresser",
      "width_cm": [
        60,
        120
      ],
      "depth_cm": [
        40,
        55
      ],
      "height_cm": [
        70,
        100
      ],
      "source": "studio_approximate"
    },
    {
      "type": "wardrobe",
      "width_cm": [
        80,
        240
      ],
      "depth_cm": [
        50,
        65
      ],
      "height_cm": [
        180,
        260
      ],
      "source": "studio_approximate"
    },
    {
      "type": "cube_storage",
      "width_cm": [
        60,
        150
      ],
      "depth_cm": [
        30,
        40
      ],
      "height_cm": [
        60,
        150
      ],
      "source": "studio_approximate"
    },
    {
      "type": "desk",
      "width_cm": [
        90,
        140
      ],
      "depth_cm": [
        50,
        70
      ],
      "height_cm": [
        72,
        76
      ],
      "source": "studio_approximate"
    },
    {
      "type": "play_table",
      "width_cm": [
        50,
        80
      ],
      "depth_cm": [
        50,
        80
      ],
      "height_cm": [
        40,
        55
      ],
      "source": "studio_approximate"
    },
    {
      "type": "bookcase",
      "width_cm": [
        40,
        100
      ],
      "depth_cm": [
        25,
        35
      ],
      "height_cm": [
        80,
        200
      ],
      "source": "studio_approximate"
    },
    {
      "type": "nightstand",
      "width_cm": [
        30,
        50
      ],
      "depth_cm": [
        30,
        45
      ],
      "height_cm": [
        35,
        60
      ],
      "source": "studio_approximate"
    },
    {
      "type": "nursing_chair",
      "width_cm": [
        70,
        95
      ],
      "depth_cm": [
        75,
        105
      ],
      "height_cm": [
        85,
        110
      ],
      "source": "studio_approximate"
    },
    {
      "type": "storage_bench",
      "width_cm": [
        60,
        120
      ],
      "depth_cm": [
        35,
        45
      ],
      "height_cm": [
        40,
        50
      ],
      "source": "studio_approximate"
    },
    {
      "type": "toy_chest",
      "width_cm": [
        50,
        90
      ],
      "depth_cm": [
        35,
        50
      ],
      "height_cm": [
        35,
        55
      ],
      "source": "studio_approximate"
    }
  ],
  "clearance_guidance": [
    {
      "use": "central_free_space",
      "minimum_cm": 90,
      "comfortable_cm": 120,
      "preferred_lower_cm": 140,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "accessible_bed_side",
      "minimum_cm": 60,
      "comfortable_cm": 70,
      "preferred_lower_cm": 80,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "center_between_opposite_parallel_beds",
      "minimum_cm": 110,
      "comfortable_cm": 120,
      "preferred_lower_cm": 140,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "local_side_or_end_passage",
      "minimum_cm": 60,
      "comfortable_cm": 70,
      "preferred_lower_cm": 80,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "crib_access",
      "minimum_cm": 60,
      "comfortable_cm": 80,
      "preferred_lower_cm": 90,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "changing_table_front",
      "minimum_cm": 70,
      "comfortable_cm": 90,
      "preferred_lower_cm": 120,
      "preferred_reference_range_upper_cm": 150,
      "maximum_cm": null
    },
    {
      "use": "sliding_wardrobe_front",
      "minimum_cm": 60,
      "comfortable_cm": 80,
      "preferred_lower_cm": 90,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "hinged_wardrobe_front",
      "minimum_cm": 80,
      "comfortable_cm": 90,
      "preferred_lower_cm": 100,
      "preferred_reference_range_upper_cm": 120,
      "maximum_cm": null
    },
    {
      "use": "drawer_front",
      "minimum_cm": 80,
      "comfortable_cm": 90,
      "preferred_lower_cm": 100,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "desk_chair_behind",
      "minimum_cm": 80,
      "comfortable_cm": 90,
      "preferred_lower_cm": 100,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    },
    {
      "use": "desk_chair_plus_passage",
      "minimum_cm": 100,
      "comfortable_cm": 110,
      "preferred_lower_cm": 120,
      "preferred_reference_range_upper_cm": null,
      "maximum_cm": null
    }
  ],
  "priority": [
    "safety_access_and_fixed_geometry",
    "preserve_retained_furniture",
    "beds_far_from_entrance_corner_when_appropriate",
    "wardrobe_only_if_authorized_visually_recessed",
    "selected_package_complements",
    "continuous_central_floor",
    "curated_styling_and_wall_placement"
  ],
  "notes": [
    "No desk forced by window",
    "No maximum clearance",
    "Nightstand 0–10 cm when appropriate and safe, not a safety rule",
    "Rug may partially overlap furniture",
    "Hinged wardrobe less than 80 cm only if actual use and full door operation verified; not a target",
    "One selected option per Mix & Match slot; 3/3/3/4 unchanged"
  ]
}
