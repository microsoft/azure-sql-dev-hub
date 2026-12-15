-- The deployment tool creates and verifies this dedicated principal separately.
GRANT SELECT ON OBJECT::app.v_projects TO [board_runtime];
GRANT SELECT ON OBJECT::app.v_members TO [board_runtime];
GRANT SELECT ON OBJECT::app.v_tasks TO [board_runtime];
GRANT EXECUTE ON OBJECT::app.task_command TO [board_runtime];
GRANT VIEW DEFINITION ON OBJECT::app.task_command TO [board_runtime];
