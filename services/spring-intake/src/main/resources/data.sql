INSERT INTO department(id, name)
SELECT 1, '도로 담당' WHERE NOT EXISTS (SELECT 1 FROM department WHERE id = 1);
INSERT INTO department(id, name)
SELECT 2, '생활환경 담당' WHERE NOT EXISTS (SELECT 1 FROM department WHERE id = 2);
INSERT INTO department(id, name)
SELECT 3, '안전 담당' WHERE NOT EXISTS (SELECT 1 FROM department WHERE id = 3);
