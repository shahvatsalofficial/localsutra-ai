resource "aws_lb" "ai_ingress" {
  load_balancer_type = "application"
  internal           = false
}

resource "aws_lb_listener" "ollama" {
  load_balancer_arn = aws_lb.ai_ingress.arn
  port              = 11434
  protocol          = "HTTP"
}