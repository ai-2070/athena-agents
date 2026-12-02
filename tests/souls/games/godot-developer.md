# Godot Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/godot-developer.md` on these with `bun scripts/soul-ab.ts godot-developer` (see `../README.md`).

## Task 1

```text
I'm new to Godot. I'm using Godot 4.3 and followed a YouTube platformer tutorial for my player. A forum said to change KinematicBody2D to CharacterBody2D, which I did, but now there's a bunch of red errors. When I fixed a couple by guessing, the player moved super slowly. Can you fix my script? My node is a CharacterBody2D with an AnimatedSprite2D child called AnimatedSprite, and I have move_left, move_right and jump in the Input Map.

extends CharacterBody2D

export var speed = 200
export var jump_force = 400
export var gravity = 1200
var velocity = Vector2.ZERO
onready var sprite = $AnimatedSprite

func _physics_process(delta):
	velocity.y += gravity * delta
	var dir = Input.get_action_strength("move_right") - Input.get_action_strength("move_left")
	velocity.x = lerp(velocity.x, dir * speed, 0.2)
	if Input.is_action_just_pressed("jump") and is_on_floor():
		velocity.y = -jump_force
	velocity = move_and_slide(velocity * delta, Vector2.UP)
	if dir != 0:
		sprite.flip_h = dir < 0
	sprite.play("run" if dir != 0 else "idle")

func hurt():
	sprite.modulate = Color.red
	yield(get_tree().create_timer(0.2), "timeout")
	sprite.modulate = Color.white
```

## Task 2

```text
Godot 4.4, GDScript, co-op shooter for 2-4 friends. ENet, one player hosts and plays (peer 1), others join by IP. Each player node has its multiplayer authority set to its peer id. Problems:

1. Clients see extra enemies that nobody else sees, and some enemies on a client can't be hit.
2. When a client shoots an enemy, sometimes the enemy dies on that client but keeps walking on the host.
3. I'm worried: can't a client just call take_damage with 99999?

Main scene has a MultiplayerSpawner with res://enemies/enemy.tscn in its Auto Spawn List and Spawn Path set to the Enemies node. Enemy has a MultiplayerSynchronizer syncing position. Code:

# level.gd (attached to the main scene, runs on every peer)
@export var enemy_scene: PackedScene
@onready var spawn_points: Array[Node] = $SpawnPoints.get_children()

func _on_wave_timer_timeout() -> void:
	var e := enemy_scene.instantiate()
	e.position = spawn_points.pick_random().global_position
	$Enemies.add_child(e)

# enemy.gd
extends CharacterBody2D
var health := 30

@rpc("any_peer", "call_local")
func take_damage(amount: int) -> void:
	health -= amount
	if health <= 0:
		queue_free()

# player.gd (relevant part)
@export var damage := 10
@onready var ray: RayCast2D = $Aim/RayCast2D

func _shoot() -> void:
	var hit := ray.get_collider()
	if hit and hit.has_method("take_damage"):
		hit.take_damage.rpc(damage)

Weapons only exist as that damage value on the player for now.
```
